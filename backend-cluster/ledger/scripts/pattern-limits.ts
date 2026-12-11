/**
 * Plugin and filter patterns too complex to run (`pattern-complexity.ts`) are
 * refused before they match any text, so they hold no worker: an unrelated
 * ledger's parse, sent while they are in the pool, is not delayed. Drives the
 * real worker pool on the live engine, then the journal service, which
 * answers a refused filter as the caller's bad input.
 *
 * The pool's round is timed through `grown` against the same round with
 * ordinary patterns in their place, which run at once: refused patterns
 * answer about as fast. One matched against the long account instead
 * backtracks past the pool's 5 s task budget, and the parse behind it waits
 * that long. A wall-clock budget did not hold: CI takes about three times as
 * long as a laptop, and a loaded machine longer still.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import type { FileMap } from "@rustledger/wasm";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import {
  createNodeWorker,
  HEALTH_ENTRY_POINT,
  HEALTH_FILES,
  RustledgerWorkerPool,
  type WorkerLike,
} from "@/foundation/rustledger";
import { grown } from "@/foundation/rustledger/__tests__/growth";
import type {
  RustledgerWorkerResponse,
  RustledgerWorkerTask,
} from "@/foundation/rustledger/rustledger-worker-protocol";
import { BadUserInputError } from "@/shared/errors";
import { poolTasks } from "./pool-tasks";
import { singleFileRepoFactory } from "./single-file-repo";

/** An account name long enough that matching it repeatedly would show. */
const LONG_ACCOUNT = `Assets:${"A".repeat(40)}`;
const NESTED = "Assets:(A+)+B";
const TOO_COMPLEX = "pattern is too complex: ";

const ledgerWith = (pluginLine: string, comment = ""): FileMap => ({
  "main.bean": [
    pluginLine,
    `2020-01-01 open ${LONG_ACCOUNT} USD`,
    "2020-01-01 open Equity:Opening",
    "",
    '2020-01-02 * "Seed"',
    `  ${LONG_ACCOUNT}  1 USD`,
    "  Equity:Opening",
    comment,
  ].join("\n"),
});

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
  console.log(`✓ ${message}`);
}

const settled = <T>(promise: Promise<T>) =>
  promise.then(
    (value) => ({ value, error: undefined }),
    (error: Error) => ({ value: undefined, error }),
  );

/**
 * A worker thread that has answered a parse. The pool times a task from when
 * it hands it over, a new worker's start included: the ts-node transpile and
 * the WASM load took about two seconds on CI and more than the 5 s budget
 * below on a loaded machine, though no pattern held the worker.
 */
async function startedWorker(): Promise<WorkerLike> {
  const worker = createNodeWorker();
  const task: RustledgerWorkerTask = {
    id: 0,
    kind: "parse",
    files: HEALTH_FILES,
    entryPoint: HEALTH_ENTRY_POINT,
    options: { applyTsPlugins: false },
  };
  await new Promise<void>((resolve, reject) => {
    worker.on("message", (response) =>
      (response as RustledgerWorkerResponse).ok
        ? resolve()
        : reject(new Error("a worker could not parse as it started")),
    );
    worker.on("error", reject);
    worker.on("exit", (code) =>
      reject(new Error(`a worker exited with code ${code} as it started`)),
    );
    worker.postMessage(task);
  });
  return worker;
}

/** A pool of two workers, both started before the pool takes them. */
async function startedPool(): Promise<RustledgerWorkerPool> {
  const ready = await Promise.all([startedWorker(), startedWorker()]);
  return new RustledgerWorkerPool({
    workerCount: 2,
    // A short budget, so a pattern that did hold a worker fails here in
    // seconds.
    taskTimeoutMs: 5_000,
    workerFactory: () => ready.pop() ?? createNodeWorker(),
  });
}

export async function verifyPatternLimits(): Promise<void> {
  // The ordinary patterns run on a pool of their own: a pattern that held a
  // worker past the budget would leave its pool starting a new one for the
  // round timed after it.
  const [ordinary, refused] = await Promise.all([
    startedPool(),
    startedPool(),
  ]);
  try {
    const plain = await refused.parse(ledgerWith(""), "main.bean");
    let rounds = 0;
    /**
     * Two plugins configured with `pattern` and a filter on `account`, sent
     * at once to `pool`'s two workers, and an unrelated parse behind them.
     * Each round's ledgers end in a comment of their own, so no parse is
     * answered from the snapshots a worker keeps.
     */
    const round =
      (pool: RustledgerWorkerPool, pattern: string, account: string) =>
      async () => {
        const comment = `; round ${(rounds += 1)}`;
        const checkCommodity = settled(
          pool.parse(
            ledgerWith(
              `plugin "beancount.plugins.check_commodity" "{'${pattern}': 'X'}"`,
              comment,
            ),
            "main.bean",
          ),
        );
        const oneCommodity = settled(
          pool.parse(
            ledgerWith(
              `plugin "beancount.plugins.onecommodity" "${pattern}"`,
              comment,
            ),
            "main.bean",
          ),
        );
        // Sent to the pool directly, past the request thread's own check.
        const filter = settled(pool.filter(plain.directives, { account }));
        const unrelated = await settled(
          pool.parse(
            { "main.bean": `2020-01-01 open Assets:Cash USD\n${comment}\n` },
            "main.bean",
          ),
        );
        return {
          unrelated,
          commodity: await checkCommodity,
          one: await oneCommodity,
          filtered: await filter,
        };
      };
    // `grown` runs the ordinary round once untimed; the other pool runs it
    // too, so both have run the plugins before either is timed.
    await round(refused, "Assets:A+B", ".*Z")();
    const { value, ms, limit } = await grown(
      round(ordinary, "Assets:A+B", ".*Z"),
      round(refused, NESTED, "(.|.)*Z"),
    );
    assert(
      ms < limit,
      `the refused plugin and filter patterns, and an unrelated parse queued behind them, answer in ${ms.toFixed(0)} ms, under ${limit.toFixed(0)} ms (64 times the same with ordinary patterns)`,
    );
    assert(
      value.unrelated.value?.valid === true,
      "the unrelated parse is answered",
    );
    assert(
      value.commodity.value?.errors.some((error) =>
        error.message.startsWith(
          `Invalid regexp: '${NESTED}' for check_commodity: ${TOO_COMPLEX}`,
        ),
      ) === true,
      "check_commodity reports a pattern too complex to run",
    );
    assert(
      value.one.value?.errors.some((error) =>
        error.message.startsWith(
          `Invalid regexp: '${NESTED}' for onecommodity: ${TOO_COMPLEX}`,
        ),
      ) === true,
      "onecommodity reports a pattern too complex to run",
    );
    const workerMessage = (
      value.filtered.error as
        | { metadata?: { originalMessage?: string } }
        | undefined
    )?.metadata?.originalMessage;
    assert(
      workerMessage?.includes("Account filter is too complex: ") === true,
      "a filter task refuses the pattern inside the worker too",
    );

    const matched = await refused.filter(plain.directives, {
      account: `^Assets:A+$`,
    });
    assert(matched.length === 2, "an ordinary regex filter still matches");
  } finally {
    await Promise.all([ordinary.close(), refused.close()]);
  }

  // Through the journal service, on the shared pool: the caller's 400, on
  // the request thread. Counted, not timed: the read hands the pool no filter
  // task, where an ordinary filter's read hands it one.
  const journal = new LedgerJournalService(
    singleFileRepoFactory(ledgerWith("")["main.bean"]!) as never,
    {} as never,
  );
  const read = (account: string) =>
    poolTasks(() =>
      settled(
        journal.getJournal({
          ledgerId: "synthetic/pattern-limits",
          userId: undefined,
          query: { account },
        }),
      ),
    );
  const tooComplex = await read("(.|.)*Z");
  assert(
    tooComplex.value.error instanceof BadUserInputError &&
      tooComplex.value.error.message.startsWith(
        "Account filter is too complex: ",
      ) &&
      tooComplex.tasks.filter === 0,
    "the journal answers a pattern too complex to run as bad input, before a worker runs it",
  );
  const answered = await read("^Assets:(A+|Cash)$");
  const { data } = answered.value.value as unknown as {
    data: { directive_type: string }[];
  };
  assert(
    data.some((row) => row.directive_type === "Transaction") &&
      answered.tasks.filter === 1,
    "the journal still filters by an ordinary regex, in a worker",
  );
}
