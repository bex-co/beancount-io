import { EventEmitter } from "node:events";
import {
  InternalServerError,
  RateLimitedError,
  ServiceUnavailableError,
} from "@/shared/errors";
import { asyncContext } from "@/shared/async-context";
import {
  RustledgerWorkerPool,
  type WorkerLike,
} from "../rustledger-worker-pool";
import { workerRejectedTotal } from "../rustledger-worker-metrics";
import type {
  RustledgerWorkerResponse,
  RustledgerWorkerTask,
} from "../rustledger-worker-protocol";

class FakeWorker extends EventEmitter implements WorkerLike {
  public readonly posted: RustledgerWorkerTask[] = [];
  public readonly terminate = jest.fn(async () => 0);
  public readonly unref = jest.fn();

  public postMessage(value: unknown): void {
    this.posted.push(value as RustledgerWorkerTask);
  }

  public respond(response: RustledgerWorkerResponse): void {
    this.emit("message", response);
  }
}

function makePool(
  options: {
    workerCount?: number;
    maxQueueDepth?: number;
    taskTimeoutMs?: number;
    filterTimeoutMs?: number;
  } = {},
) {
  const workers: FakeWorker[] = [];
  const pool = new RustledgerWorkerPool({
    workerCount: options.workerCount ?? 1,
    maxQueueDepth: options.maxQueueDepth ?? 1,
    taskTimeoutMs: options.taskTimeoutMs ?? 1000,
    filterTimeoutMs: options.filterTimeoutMs,
    workerFactory: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  return { pool, workers };
}

describe("RustledgerWorkerPool", () => {
  it("executes parsing in a worker and returns its materialized snapshot", async () => {
    const { pool, workers } = makePool();
    const promise = pool.parse({ "main.bean": "" }, "main.bean");
    const task = workers[0].posted[0];

    workers[0].respond({
      id: task.id,
      ok: true,
      value: {
        valid: true,
        errors: [],
        options: {} as never,
        directives: [],
        directiveCount: 0,
      },
    });

    await expect(promise).resolves.toEqual(
      expect.objectContaining({ valid: true, directiveCount: 0 }),
    );
    await pool.close();
  });

  it("forwards query options including repoPaths into the worker task", async () => {
    const { pool, workers } = makePool();
    const files = { "main.bean": 'option "documents" "docs"\n' };
    const repoPaths = [
      "main.bean",
      "docs/Assets/Bank/Checking/2026-01-03.statement.txt",
    ];
    const promise = pool.query(files, "main.bean", "SELECT * FROM #documents", {
      repoPaths,
    });
    const task = workers[0].posted[0];
    expect(task).toEqual(
      expect.objectContaining({
        kind: "query",
        files,
        entryPoint: "main.bean",
        query: "SELECT * FROM #documents",
        options: { repoPaths },
      }),
    );

    workers[0].respond({
      id: task.id,
      ok: true,
      value: { columns: ["date"], rows: [["2026-01-03"]], errors: [] },
    });
    await expect(promise).resolves.toEqual({
      columns: ["date"],
      rows: [["2026-01-03"]],
      errors: [],
    });
    await pool.close();
  });

  it("executes directive filtering in a worker", async () => {
    const { pool, workers } = makePool();
    const directives = [
      {
        type: "open" as const,
        date: "2024-01-01",
        account: "Assets:Cash",
        currencies: ["USD"],
      },
    ];
    const promise = pool.filter(directives, { account: "Assets" });
    const task = workers[0].posted[0];
    expect(task).toEqual(
      expect.objectContaining({ kind: "filter", directives }),
    );

    workers[0].respond({ id: task.id, ok: true, value: [0] });
    await expect(promise).resolves.toEqual([0]);
    await pool.close();
  });

  // w1/237: a batch resolves in one task, so one parse serves every entry.
  it("resolves a batch of source slices in one bounded worker task", async () => {
    const { pool, workers } = makePool();
    const files = { "main.bean": "2024-01-01 open Assets:Cash\n" };
    const promise = pool.findEntrySlices(files, "main.bean", [
      "entry-hash",
      "missing",
    ]);
    expect(workers.flatMap((worker) => worker.posted)).toHaveLength(1);
    const task = workers[0].posted[0];
    expect(task).toEqual(
      expect.objectContaining({
        kind: "find-entry-slices",
        files,
        entryPoint: "main.bean",
        entryHashes: ["entry-hash", "missing"],
      }),
    );

    const slice = {
      file: "main.bean",
      startLine: 0,
      endLine: 1,
      sha256: "slice-sha",
      slice: files["main.bean"],
      localOccurrence: 0,
    };
    workers[0].respond({ id: task.id, ok: true, value: [slice, null] });
    await expect(promise).resolves.toEqual([slice, null]);
    await pool.close();
  });

  it("counts directives in a bounded worker task", async () => {
    const { pool, workers } = makePool();
    const files = {
      "main.bean": 'include "2024.bean"\n',
      "2024.bean": "2024-01-01 open Assets:Cash\n",
    };
    const promise = pool.countDirectives(files, "main.bean");
    const task = workers[0].posted[0];
    expect(task).toEqual(
      expect.objectContaining({
        kind: "directive-count",
        files,
        entryPoint: "main.bean",
      }),
    );

    workers[0].respond({ id: task.id, ok: true, value: 1 });
    await expect(promise).resolves.toBe(1);
    await pool.close();
  });

  it("warms the worker with a real parse task before startup readiness", async () => {
    const { pool, workers } = makePool();
    const promise = pool.warmup();
    const task = workers[0].posted[0];
    expect(task).toEqual(expect.objectContaining({ kind: "parse" }));

    workers[0].respond({
      id: task.id,
      ok: true,
      value: {
        valid: true,
        errors: [],
        options: {} as never,
        directives: [],
        directiveCount: 1,
      },
    });
    await expect(promise).resolves.toBeUndefined();
    await pool.close();
  });

  it("counts each refusal under its caller", async () => {
    workerRejectedTotal.reset();
    const { pool } = makePool({ maxQueueDepth: 0 });
    const query = () =>
      pool.query({ "main.bean": "" }, "main.bean", "SELECT 1");
    const running = query();
    await expect(query()).rejects.toBeInstanceOf(RateLimitedError);
    await expect(
      asyncContext.run({ requestId: "crawler", anonymous: true }, query),
    ).rejects.toBeInstanceOf(RateLimitedError);

    const { values } = await workerRejectedTotal.get();
    expect(values.map(({ labels, value }) => [labels.caller, value])).toEqual([
      ["signed_in", 1],
      ["anonymous", 1],
    ]);
    running.catch(() => undefined);
    await pool.close();
  });

  it("applies backpressure when workers and the bounded queue are full", async () => {
    const { pool, workers } = makePool({ maxQueueDepth: 1 });
    const first = pool.query({ "main.bean": "" }, "main.bean", "SELECT 1");
    const second = pool.query({ "main.bean": "" }, "main.bean", "SELECT 2");

    await expect(
      pool.query({ "main.bean": "" }, "main.bean", "SELECT 3"),
    ).rejects.toBeInstanceOf(RateLimitedError);

    const firstTask = workers[0].posted[0];
    workers[0].respond({
      id: firstTask.id,
      ok: true,
      value: { columns: [], rows: [], errors: [] },
    });
    await expect(first).resolves.toEqual({ columns: [], rows: [], errors: [] });

    const secondTask = workers[0].posted[1];
    workers[0].respond({
      id: secondTask.id,
      ok: true,
      value: { columns: [], rows: [], errors: [] },
    });
    await expect(second).resolves.toEqual({
      columns: [],
      rows: [],
      errors: [],
    });
    await pool.close();
  });

  // A WASM trap can leave the worker's engine instance poisoned, so the worker
  // answers its caller and then exits (see `engine-health.ts`). The pool must
  // route the NEXT task to a replacement thread rather than the retired one,
  // which is what kept a single bad query failing every later request.
  // The retirement must take effect while the response is being handled, NOT
  // when the thread's `exit` finally lands: between those two moments the slot
  // looks idle and healthy, and `pump()` would hand the poisoned instance to
  // the next caller — an unrelated ledger's parse, in the incident this fixes.
  // So no `exit` is emitted here: the flag alone has to replace the worker.
  it("retires a poisoned worker while handling its response", async () => {
    const { pool, workers } = makePool();
    const first = pool.query({ "main.bean": "" }, "main.bean", "SELECT 1");

    workers[0].respond({
      id: workers[0].posted[0].id,
      ok: false,
      error: { name: "RuntimeError", message: "memory access out of bounds" },
      poisoned: true,
    });
    await expect(first).rejects.toBeInstanceOf(InternalServerError);
    expect(workers[0].terminate).toHaveBeenCalledTimes(1);

    const second = pool.query({ "main.bean": "" }, "main.bean", "SELECT 1");
    expect(workers).toHaveLength(2);
    expect(workers[1].posted).toHaveLength(1);

    workers[1].respond({
      id: workers[1].posted[0].id,
      ok: true,
      value: { columns: [], rows: [], errors: [] },
    });
    await expect(second).resolves.toEqual({
      columns: [],
      rows: [],
      errors: [],
    });
    await pool.close();
  });

  it("keeps a worker whose task failed without poisoning it", async () => {
    const { pool, workers } = makePool();
    const first = pool.query({ "main.bean": "" }, "main.bean", "SELECT 1");

    workers[0].respond({
      id: workers[0].posted[0].id,
      ok: false,
      error: { name: "Error", message: "ordinary query error" },
    });
    await expect(first).rejects.toBeInstanceOf(InternalServerError);

    // An invalid query must not cost a thread — only a failed probe does.
    const second = pool.query({ "main.bean": "" }, "main.bean", "SELECT 1");
    expect(workers).toHaveLength(1);
    expect(workers[0].posted).toHaveLength(2);
    expect(workers[0].terminate).not.toHaveBeenCalled();

    workers[0].respond({
      id: workers[0].posted[1].id,
      ok: true,
      value: { columns: [], rows: [], errors: [] },
    });
    await expect(second).resolves.toBeDefined();
    await pool.close();
  });

  it("rejects the in-flight task when a worker exits before replying", async () => {
    const { pool, workers } = makePool();
    const inFlight = pool.query({ "main.bean": "" }, "main.bean", "SELECT 1");

    workers[0].emit("exit", 1);

    await expect(inFlight).rejects.toBeInstanceOf(InternalServerError);
    await pool.close();
  });

  it("terminates timed-out synchronous work and frees capacity", async () => {
    jest.useFakeTimers();
    const { pool, workers } = makePool({ taskTimeoutMs: 10 });
    const query = pool.query(
      { "main.bean": "" },
      "main.bean",
      "SELECT account",
    );

    jest.advanceTimersByTime(10);

    await expect(query).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(workers[0].terminate).toHaveBeenCalledTimes(1);
    await pool.close();
    jest.useRealTimers();
  });

  it("bounds a filter task well inside the parse budget, by default", async () => {
    jest.useFakeTimers();
    const { pool, workers } = makePool({
      workerCount: 2,
      taskTimeoutMs: 120_000,
    });
    const parse = pool.parse({ "main.bean": "" }, "main.bean");
    const filter = pool.filter([], { account: "Assets" });

    jest.advanceTimersByTime(10_000);

    await expect(filter).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(workers[1].terminate).toHaveBeenCalledTimes(1);
    // The parse keeps its own budget and its worker.
    expect(workers[0].terminate).not.toHaveBeenCalled();
    workers[0].respond({
      id: workers[0].posted[0].id,
      ok: true,
      value: {
        valid: true,
        errors: [],
        options: {} as never,
        directives: [],
        directiveCount: 0,
      },
    });
    await expect(parse).resolves.toEqual(
      expect.objectContaining({ valid: true }),
    );
    await pool.close();
    jest.useRealTimers();
  });

  it("takes a filter bound of its own", async () => {
    jest.useFakeTimers();
    const { pool } = makePool({ taskTimeoutMs: 1000, filterTimeoutMs: 5 });
    const filter = pool.filter([], { account: "Assets" });

    jest.advanceTimersByTime(5);

    await expect(filter).rejects.toBeInstanceOf(ServiceUnavailableError);
    await pool.close();
    jest.useRealTimers();
  });

  describe("worker choice", () => {
    const LARGE = { "main.bean": "; a large ledger" };
    const SMALL = { "main.bean": "" };
    const RESULT = { columns: [], rows: [], errors: [] };
    const query = (pool: RustledgerWorkerPool, files: typeof LARGE) =>
      pool.query(files, "main.bean", "SELECT 1");
    const anonymously = <T>(run: () => T): T =>
      asyncContext.run({ requestId: "crawler", anonymous: true }, run);
    /** Answer the worker's latest task. */
    const finish = (worker: FakeWorker) =>
      worker.respond({
        id: worker.posted[worker.posted.length - 1].id,
        ok: true,
        value: RESULT,
      });

    it("sends a ledger back to the worker that has it, whichever is idle", async () => {
      const { pool, workers } = makePool({ workerCount: 2 });
      const first = [query(pool, LARGE), query(pool, SMALL)];
      workers.forEach(finish);
      await Promise.all(first);

      const small = query(pool, SMALL);
      expect(workers.map((worker) => worker.posted.length)).toEqual([1, 2]);
      const large = query(pool, LARGE);
      expect(workers.map((worker) => worker.posted.length)).toEqual([2, 2]);

      workers.forEach(finish);
      await Promise.all([small, large]);
      await pool.close();
    });

    it("waits for the worker loading the same ledger, and lets others pass", async () => {
      const { pool, workers } = makePool({ workerCount: 2 });
      const loading = query(pool, LARGE);
      const waiting = query(pool, LARGE);
      expect(workers).toHaveLength(1);

      // The one place in the queue is taken, but this ledger can start at once.
      const other = query(pool, SMALL);
      expect(workers[1].posted).toHaveLength(1);

      finish(workers[0]);
      await loading;
      expect(workers[0].posted).toHaveLength(2);
      workers.forEach(finish);
      await Promise.all([waiting, other]);
      await pool.close();
    });

    it("does not wait for a warm worker busy on another ledger", async () => {
      const { pool, workers } = makePool({ workerCount: 2 });
      const warm = pool.parse(LARGE, "main.bean");
      const busy = query(pool, SMALL);
      // One page's report and query cache apart, so they run side by side.
      expect(workers).toHaveLength(2);
      workers.forEach(finish);
      await Promise.all([warm, busy]);

      const again = query(pool, SMALL);
      const elsewhere = pool.findEntrySlices(SMALL, "main.bean", ["hash"]);
      expect(workers.map((worker) => worker.posted.length)).toEqual([2, 2]);
      workers.forEach(finish);
      await Promise.all([again, elsewhere]);
      await pool.close();
    });

    it("gives a crawl a third of the workers and never the signed-in ones", async () => {
      const { pool, workers } = makePool({ workerCount: 3 });
      const page = (index: number) => ({ "main.bean": ";".repeat(index) });
      const crawl = [1, 2].map((index) =>
        anonymously(() => query(pool, page(index))),
      );
      expect(workers).toHaveLength(1);
      await expect(
        anonymously(() => query(pool, page(3))),
      ).rejects.toBeInstanceOf(RateLimitedError);

      // Signed-in readers have the other two workers and a queue of their own.
      const readers = [LARGE, SMALL].map((files) => query(pool, files));
      const queued = query(pool, page(9));
      expect(workers).toHaveLength(3);
      expect(workers.map((worker) => worker.posted.length)).toEqual([1, 1, 1]);

      // An idle worker of the others' does not take the waiting page.
      finish(workers[1]);
      finish(workers[2]);
      await Promise.all(readers);
      expect(workers.map((worker) => worker.posted.length)).toEqual([1, 2, 1]);

      finish(workers[0]);
      expect(workers[0].posted).toHaveLength(2);
      finish(workers[0]);
      finish(workers[1]);
      await Promise.all([...crawl, queued]);
      await pool.close();
    });

    it("reads one ledger for both kinds of caller at once", async () => {
      const { pool, workers } = makePool({ workerCount: 3 });
      const crawler = anonymously(() => query(pool, LARGE));
      const reader = query(pool, LARGE);
      expect(workers.map((worker) => worker.posted.length)).toEqual([1, 1]);
      workers.forEach(finish);
      await Promise.all([crawler, reader]);
      await pool.close();
    });

    it("shares two workers, one of them at most with anonymous readers", async () => {
      const { pool, workers } = makePool({ workerCount: 2 });
      const crawl = [LARGE, SMALL].map((files) =>
        anonymously(() => query(pool, files)),
      );
      expect(workers).toHaveLength(1);
      const reader = pool.parse(SMALL, "main.bean");
      expect(workers[1].posted).toHaveLength(1);
      finish(workers[0]);
      await crawl[0];
      workers.forEach(finish);
      await Promise.all([crawl[1], reader]);

      const readers = [LARGE, SMALL].map((files) => query(pool, files));
      expect(workers.every((worker) => worker.posted.length >= 2)).toBe(true);
      workers.forEach(finish);
      await Promise.all(readers);
      await pool.close();
    });

    it("starts another thread only when the idle one has no room", async () => {
      const { pool, workers } = makePool({ workerCount: 2 });
      const read = async (index: number) => {
        const done = query(pool, { "main.bean": ";".repeat(index) });
        const latest = workers.reduce((a, b) =>
          (b.posted[b.posted.length - 1]?.id ?? 0) >
          (a.posted[a.posted.length - 1]?.id ?? 0)
            ? b
            : a,
        );
        finish(latest);
        await done;
      };
      for (let index = 0; index < 8; index += 1) await read(index);
      expect(workers).toHaveLength(1);
      await read(8);
      expect(workers.map((worker) => worker.posted.length)).toEqual([8, 1]);
      await pool.close();
    });

    it("lets anonymous readers use a pool of one", async () => {
      const { pool, workers } = makePool();
      const read = anonymously(() => query(pool, SMALL));
      finish(workers[0]);
      await expect(read).resolves.toEqual(RESULT);
      await pool.close();
    });
  });
});
