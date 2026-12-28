import { EventEmitter } from "node:events";
import { availableParallelism } from "node:os";
import { extname, join } from "node:path";
import { getHeapStatistics, setFlagsFromString } from "node:v8";
import { Worker } from "node:worker_threads";
import type { DirectiveJson, FileMap, QueryResult } from "@rustledger/wasm";
import {
  InternalServerError,
  RateLimitedError,
  ServiceUnavailableError,
} from "@/shared/errors";
import type {
  LedgerSnapshot,
  ParseLedgerOptions,
  QueryLedgerOptions,
} from "./engine";
import {
  HEALTH_DIRECTIVE_COUNT,
  HEALTH_ENTRY_POINT,
  HEALTH_FILES,
} from "./engine-health";
import type { FilterOptions } from "./directive-filter";
import type { DirectiveSourceLocation } from "./plugins/provenance";
import type { EntrySlice } from "./source-slice";
import type {
  RustledgerWorkerResponse,
  RustledgerWorkerTask,
  RustledgerWorkerValue,
} from "./rustledger-worker-protocol";
import { config } from "@/config";
import { isAnonymousRequest } from "@/shared/async-context";
import {
  workerQueueSeconds,
  workerRejectedTotal,
  workerRunSeconds,
} from "./rustledger-worker-metrics";
import { workerAffinityKey } from "./rustledger-worker-affinity";

const DEFAULT_WORKER_COUNT = Math.max(
  1,
  Math.min(2, availableParallelism() - 1),
);
/** Waiting tasks allowed for signed-in callers, and as many again for anonymous. */
const DEFAULT_MAX_QUEUE_DEPTH = 32;
/** As many ledgers as a worker's own snapshot cache keeps (`engine.ts`). */
const MAX_WARM_KEYS = 8;
// Sized for the LARGEST ledger the loader admits (32 MB / 4096 files), not the
// typical one: a single 'parse' task can run several sequential full WASM
// passes (raw parse, source-details probe, plugin revalidation), and a timeout
// that a valid ledger can legitimately exceed turns it permanently unusable —
// every coalesced request re-times-out at this bound, 503s all callers, and
// kills the in-flight worker in a respawn loop.
const DEFAULT_TASK_TIMEOUT_MS = 120_000;
// A filter task walks an already-parsed stream: about a second for a stream
// the size of the largest ledger the loader admits, with no WASM pass. Its own
// bound frees the worker long before the parse budget would.
const DEFAULT_FILTER_TIMEOUT_MS = 10_000;

/**
 * A worker's heap limit, clearly below the process's own: a task that reaches
 * it ends its worker and fails alone, and the pool starts another. 768 MB
 * parses a ledger of the loader's maximum size; a process with a small heap
 * gives its workers less.
 */
const WORKER_HEAP_MB = Math.floor(
  Math.min(768, (getHeapStatistics().heap_size_limit / 2 ** 20) * 0.75),
);

export interface WorkerLike {
  on(event: "message", listener: (value: unknown) => void): this;
  on(event: "error", listener: (error: Error) => void): this;
  on(event: "exit", listener: (code: number) => void): this;
  postMessage(value: unknown): void;
  terminate(): Promise<number>;
  unref(): void;
}

type WorkerFactory = () => WorkerLike;

interface PendingTask<T extends RustledgerWorkerValue> {
  task: RustledgerWorkerTask;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
  timeout?: NodeJS.Timeout;
  /** What the task leaves cached in its worker; undefined when nothing. */
  affinityKey?: string;
  anonymous: boolean;
  enqueuedAt: number;
  /** Records the run time, however the task ends. */
  onSettled?: () => void;
}

interface WorkerSlot {
  worker: WorkerLike;
  /** The callers it serves, in a partitioned pool. */
  anonymous: boolean;
  /** Affinity keys this worker ran, least recently used first. */
  warmKeys: Set<string>;
  current?: PendingTask<RustledgerWorkerValue>;
  removed: boolean;
}

export interface RustledgerWorkerPoolOptions {
  workerCount?: number;
  maxQueueDepth?: number;
  taskTimeoutMs?: number;
  /** The bound for `filter` tasks; every other kind gets `taskTimeoutMs`. */
  filterTimeoutMs?: number;
  workerFactory?: WorkerFactory;
}

/** A worker thread on `rustledger-worker`, as the pool starts one outside jest. */
export function createNodeWorker(): WorkerLike {
  const sourceExtension = extname(__filename);
  const workerPath = join(__dirname, `rustledger-worker${sourceExtension}`);
  // A `--max-old-space-size` the process was started with overrides every
  // worker's own limit below. This thread's heap is already sized, so clearing
  // the flag changes only the workers.
  setFlagsFromString("--max-old-space-size=0");
  const worker = new Worker(workerPath, {
    resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
    // Compiled production workers load `.js` directly. Development runs the
    // `.ts` entry through the same transpile-only/path-alias hooks as the
    // ts-node server process.
    ...(sourceExtension === ".ts"
      ? {
          execArgv: [
            "-r",
            "ts-node/register/transpile-only",
            "-r",
            "tsconfig-paths/register",
          ],
        }
      : {}),
  });
  worker.unref();
  return worker;
}

/**
 * The pool's worker under jest: each task is answered on the calling thread by
 * the handler a worker thread runs (`rustledger-worker-task.ts`). A thread
 * would load that handler's import graph through ts-node, outside jest's
 * transform cache and its `jest.mock`s, which took one suite's first filter
 * 1.4 s on a quiet machine and past jest's 10 s limit on a loaded one
 * (w31-routine/467). Tasks and replies are still structured-cloned, as
 * `postMessage` clones them, so a test sees what crosses the thread boundary;
 * `verify:rustledger` runs the thread itself.
 */
class InProcessWorker extends EventEmitter implements WorkerLike {
  private terminated = false;

  public postMessage(value: unknown): void {
    const task = structuredClone(value) as RustledgerWorkerTask;
    void import("./rustledger-worker-task")
      .then(({ runRustledgerWorkerTask }) => runRustledgerWorkerTask(task))
      .then((response) => structuredClone(response))
      .then(
        (response) => {
          if (!this.terminated) this.emit("message", response);
        },
        (error: unknown) => {
          if (!this.terminated) this.emit("error", error);
        },
      );
  }

  public terminate(): Promise<number> {
    this.terminated = true;
    return Promise.resolve(1);
  }

  /** Nothing to unref: no thread holds the event loop open. */
  public unref(): void {}
}

/** The `caller` label of the worker metrics. */
function callerLabel(anonymous: boolean): "anonymous" | "signed_in" {
  return anonymous ? "anonymous" : "signed_in";
}

/**
 * Bounded worker-thread pool for all request-path RustLedger parsing and BQL.
 * Synchronous WASM never runs on the API event loop; a finite queue provides
 * backpressure, and timed-out work is interrupted by terminating its worker.
 *
 * Each worker caches the ledgers it parsed, so a task goes to a worker that
 * already ran its ledger. While that worker is busy on the same ledger the task
 * waits for it, since any other worker would repeat the parse; busy on another
 * ledger, the task takes an idle worker instead.
 *
 * Anonymous readers, crawlers among them, wait in a queue of their own. From
 * three workers up, a third of the pool is theirs and the rest never runs their
 * work, so they cannot evict what a signed-in reader's worker has cached. Two
 * workers are shared, one of them at most to anonymous readers, so that a
 * deployment without any keeps its whole pool.
 */
export class RustledgerWorkerPool {
  /** How many worker threads this pool runs at most. */
  public readonly workerCount: number;
  /** Whether each worker serves only one kind of caller. */
  private readonly partitioned: boolean;
  /** How many workers anonymous and signed-in tasks may each hold at once. */
  private readonly anonymousWorkerCount: number;
  private readonly signedInWorkerCount: number;
  private readonly maxQueueDepth: number;
  private readonly taskTimeoutMs: number;
  private readonly filterTimeoutMs: number;
  private readonly workerFactory: WorkerFactory;
  private readonly workers: WorkerSlot[] = [];
  private readonly queue: Array<PendingTask<RustledgerWorkerValue>> = [];
  private nextTaskId = 1;
  private closed = false;

  constructor(options: RustledgerWorkerPoolOptions = {}) {
    this.workerCount = Math.max(1, options.workerCount ?? DEFAULT_WORKER_COUNT);
    this.partitioned = this.workerCount >= 3;
    this.anonymousWorkerCount = Math.max(1, Math.floor(this.workerCount / 3));
    this.signedInWorkerCount = this.partitioned
      ? this.workerCount - this.anonymousWorkerCount
      : this.workerCount;
    this.maxQueueDepth = Math.max(
      0,
      options.maxQueueDepth ?? DEFAULT_MAX_QUEUE_DEPTH,
    );
    this.taskTimeoutMs = Math.max(
      1,
      options.taskTimeoutMs ?? DEFAULT_TASK_TIMEOUT_MS,
    );
    this.filterTimeoutMs = Math.max(
      1,
      options.filterTimeoutMs ??
        Math.min(DEFAULT_FILTER_TIMEOUT_MS, this.taskTimeoutMs),
    );
    this.workerFactory =
      options.workerFactory ??
      (process.env.JEST_WORKER_ID !== undefined
        ? () => new InProcessWorker()
        : createNodeWorker);
  }

  public parse(
    files: FileMap,
    entryPoint: string,
    options: ParseLedgerOptions = {},
  ): Promise<LedgerSnapshot> {
    return this.enqueue<LedgerSnapshot>({
      id: this.nextTaskId,
      kind: "parse",
      files,
      entryPoint,
      options,
    });
  }

  /** Start a worker and prove that its JS bundle plus WASM asset can parse. */
  public async warmup(): Promise<void> {
    const snapshot = await this.parse(HEALTH_FILES, HEALTH_ENTRY_POINT, {
      applyTsPlugins: false,
    });
    if (!snapshot.valid || snapshot.directiveCount !== HEALTH_DIRECTIVE_COUNT) {
      throw new InternalServerError(
        "RustLedger worker warmup returned an invalid snapshot",
      );
    }
  }

  public query(
    files: FileMap,
    entryPoint: string,
    query: string,
    options: QueryLedgerOptions = {},
  ): Promise<QueryResult> {
    return this.enqueue<QueryResult>({
      id: this.nextTaskId,
      kind: "query",
      files,
      entryPoint,
      query,
      options,
    });
  }

  public filter(
    directives: DirectiveJson[],
    options: FilterOptions,
    sourceLocations?: Array<DirectiveSourceLocation | null>,
  ): Promise<number[]> {
    return this.enqueue<number[]>({
      id: this.nextTaskId,
      kind: "filter",
      directives,
      options,
      sourceLocations,
    });
  }

  public countDirectives(files: FileMap, entryPoint: string): Promise<number> {
    return this.enqueue<number>({
      id: this.nextTaskId,
      kind: "directive-count",
      files,
      entryPoint,
    });
  }

  public findEntrySlices(
    files: FileMap,
    entryPoint: string,
    entryHashes: string[],
  ): Promise<(EntrySlice | null)[]> {
    return this.enqueue<(EntrySlice | null)[]>({
      id: this.nextTaskId,
      kind: "find-entry-slices",
      files,
      entryPoint,
      entryHashes,
    });
  }

  private enqueue<T extends RustledgerWorkerValue>(
    task: RustledgerWorkerTask,
  ): Promise<T> {
    if (this.closed) {
      return Promise.reject(
        new ServiceUnavailableError("RustLedger worker pool"),
      );
    }

    const pending: PendingTask<T> = {
      task,
      // Replaced below, before the task can be dispatched.
      resolve: () => undefined,
      reject: () => undefined,
      affinityKey: workerAffinityKey(task),
      anonymous: isAnonymousRequest(),
      enqueuedAt: performance.now(),
    };
    const waiting = this.queue.filter(
      (queued) => queued.anonymous === pending.anonymous,
    ).length;
    if (waiting >= this.maxQueueDepth && !this.canStart(pending)) {
      workerRejectedTotal.inc({ caller: callerLabel(pending.anonymous) });
      return Promise.reject(
        new RateLimitedError(
          1,
          "Ledger processing capacity is full. Please retry shortly.",
        ),
      );
    }

    this.nextTaskId += 1;
    return new Promise<T>((resolve, reject) => {
      pending.resolve = resolve;
      pending.reject = reject;
      this.queue.push(pending as PendingTask<RustledgerWorkerValue>);
      this.pump();
    });
  }

  /**
   * Whether a task can run now: a worker is free for its caller, and no worker
   * is busy on the same ledger.
   */
  private canStart(
    pending: Pick<PendingTask<never>, "affinityKey" | "anonymous">,
  ): boolean {
    const running = this.workers.filter((slot) => slot.current);
    if (running.length >= this.workerCount) return false;
    const held = running.filter(
      (slot) => slot.current?.anonymous === pending.anonymous,
    ).length;
    if (held >= this.workersFor(pending.anonymous)) return false;
    return (
      pending.affinityKey === undefined ||
      !running.some(
        (slot) =>
          slot.current?.affinityKey === pending.affinityKey &&
          this.serves(slot, pending.anonymous),
      )
    );
  }

  private workersFor(anonymous: boolean): number {
    return anonymous ? this.anonymousWorkerCount : this.signedInWorkerCount;
  }

  private serves(slot: WorkerSlot, anonymous: boolean): boolean {
    return !this.partitioned || slot.anonymous === anonymous;
  }

  /** A worker warm for the key, else the idle one with most room, else a new one. */
  private takeSlot({
    affinityKey,
    anonymous,
  }: Pick<PendingTask<never>, "affinityKey" | "anonymous">): WorkerSlot {
    const own = this.workers.filter((slot) => this.serves(slot, anonymous));
    const idle = own.filter((slot) => !slot.current);
    const warm =
      affinityKey === undefined
        ? undefined
        : idle.find((slot) => slot.warmKeys.has(affinityKey));
    if (warm) return warm;
    // A thread takes about a second to start, so an idle one is used first
    // unless this task would evict a ledger from it.
    const hasRoom =
      affinityKey === undefined
        ? idle.length > 0
        : idle.some((slot) => slot.warmKeys.size < MAX_WARM_KEYS);
    if (
      !hasRoom &&
      own.length <
        (this.partitioned ? this.workersFor(anonymous) : this.workerCount)
    ) {
      return this.createSlot(anonymous);
    }
    return idle.reduce((least, slot) =>
      slot.warmKeys.size < least.warmKeys.size ? slot : least,
    );
  }

  /** Start every waiting task that can run, oldest first. */
  private pump(): void {
    for (;;) {
      const index = this.queue.findIndex((pending) => this.canStart(pending));
      if (index < 0) return;
      const [pending] = this.queue.splice(index, 1);
      let slot: WorkerSlot;
      try {
        slot = this.takeSlot(pending);
      } catch (error) {
        pending.reject(
          new InternalServerError(
            "Failed to start RustLedger worker",
            error instanceof Error ? error : new Error(String(error)),
          ),
        );
        continue;
      }
      this.dispatch(slot, pending);
    }
  }

  private dispatch(
    slot: WorkerSlot,
    pending: PendingTask<RustledgerWorkerValue>,
  ): void {
    const { affinityKey, task } = pending;
    const labels = {
      kind: task.kind,
      caller: callerLabel(pending.anonymous),
      cache:
        affinityKey === undefined
          ? "none"
          : slot.warmKeys.has(affinityKey)
            ? "warm"
            : "cold",
    };
    const startedAt = performance.now();
    workerQueueSeconds.observe(labels, (startedAt - pending.enqueuedAt) / 1000);
    pending.onSettled = () =>
      workerRunSeconds.observe(labels, (performance.now() - startedAt) / 1000);

    if (affinityKey !== undefined) {
      slot.warmKeys.delete(affinityKey);
      slot.warmKeys.add(affinityKey);
      if (slot.warmKeys.size > MAX_WARM_KEYS) {
        const [oldest] = slot.warmKeys;
        slot.warmKeys.delete(oldest);
      }
    }
    slot.current = pending;
    pending.timeout = setTimeout(
      () => {
        this.failSlot(
          slot,
          new ServiceUnavailableError("RustLedger worker", 1),
          true,
        );
      },
      task.kind === "filter" ? this.filterTimeoutMs : this.taskTimeoutMs,
    );
    slot.worker.postMessage(task);
  }

  private createSlot(anonymous: boolean): WorkerSlot {
    const worker = this.workerFactory();
    const slot: WorkerSlot = {
      worker,
      anonymous,
      warmKeys: new Set(),
      removed: false,
    };
    this.workers.push(slot);
    worker.on("message", (value) => {
      this.handleResponse(slot, value as RustledgerWorkerResponse);
    });
    worker.on("error", (error) => {
      this.failSlot(slot, error, true);
    });
    worker.on("exit", (code) => {
      if (!slot.removed && !this.closed) {
        this.failSlot(
          slot,
          new Error(`RustLedger worker exited with code ${code}`),
          false,
        );
      }
    });
    return slot;
  }

  private handleResponse(
    slot: WorkerSlot,
    response: RustledgerWorkerResponse,
  ): void {
    const pending = slot.current;
    if (!pending || pending.task.id !== response.id) {
      this.failSlot(
        slot,
        new Error("RustLedger worker returned an unexpected task response"),
        true,
      );
      return;
    }

    if (pending.timeout) clearTimeout(pending.timeout);
    pending.onSettled?.();
    slot.current = undefined;
    if (response.ok) {
      pending.resolve(response.value);
    } else {
      pending.reject(
        new InternalServerError(
          "RustLedger worker failed",
          new Error(`${response.error.name}: ${response.error.message}`),
        ),
      );
      if (response.poisoned) {
        // Retire the slot BEFORE pump() can hand it the next task. `pending`
        // is already settled and `slot.current` cleared, so this only removes
        // and terminates the thread — no second caller is failed. The thread's
        // own `exit` then finds `slot.removed` and stays quiet.
        this.failSlot(
          slot,
          new Error(
            `RustLedger worker retired after ${response.error.name}: its engine instance failed the liveness probe`,
          ),
          true,
        );
        return;
      }
    }
    this.pump();
  }

  private failSlot(slot: WorkerSlot, error: Error, terminate: boolean): void {
    if (slot.removed) return;
    slot.removed = true;
    const index = this.workers.indexOf(slot);
    if (index >= 0) this.workers.splice(index, 1);

    const pending = slot.current;
    slot.current = undefined;
    if (pending?.timeout) clearTimeout(pending.timeout);
    pending?.onSettled?.();
    pending?.reject(
      error instanceof ServiceUnavailableError
        ? error
        : new InternalServerError("RustLedger worker failed", error),
    );
    if (terminate) void slot.worker.terminate();
    this.pump();
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const unavailable = new ServiceUnavailableError("RustLedger worker pool");
    this.queue.splice(0).forEach((pending) => pending.reject(unavailable));
    this.workers.forEach((slot) => {
      if (slot.current?.timeout) clearTimeout(slot.current.timeout);
      slot.current?.reject(unavailable);
      slot.current = undefined;
      slot.removed = true;
    });
    await Promise.all(
      this.workers.splice(0).map((slot) => slot.worker.terminate()),
    );
  }
}

let sharedPool: RustledgerWorkerPool | undefined;

export function getRustledgerWorkerPool(): RustledgerWorkerPool {
  sharedPool ??= new RustledgerWorkerPool({
    workerCount: config.rustledgerWorkers,
  });
  return sharedPool;
}

export async function closeRustledgerWorkerPool(): Promise<void> {
  const pool = sharedPool;
  sharedPool = undefined;
  await pool?.close();
}
