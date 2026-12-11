/**
 * Includes nested past `MAX_INCLUDE_DEPTH`, on the live engine through the
 * real services and the worker pool (w31-routine/462). rustledger 0.24.0
 * recurses once per level of include and traps (`memory access out of
 * bounds`) on a chain 1,671 deep in a worker, so every read and check of such
 * a ledger answered 500 `RustLedger worker failed`; 0.25.0 traps at 1,324.
 * Stock 3.2.3 loads a chain 4,096 deep. The service now refuses a file more
 * than `MAX_INCLUDE_DEPTH` includes below the entry point before the engine
 * runs, a 400 naming the include, and loads a chain at the limit as before.
 *
 * The raw engine runs in a thread of its own, so its trap cannot leave this
 * process's instance unusable for the checks after it. It must load a chain
 * twice the limit deep, the deepest it is handed (each glob include reaches
 * its files through a list file, one level more), and it still traps on a
 * chain as long as a ledger's files may be: once it loads that, the limit can
 * go.
 *
 * A refused read is checked by what it does, not by a wall-clock budget: it
 * hands the worker pool no task. No smaller run of it exists to time it
 * against, since a chain at the limit is loaded, not refused.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { ok, strictEqual } from "node:assert";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Worker } from "node:worker_threads";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { MAX_LEDGER_FILE_MAP_FILES } from "@/foundation/rustledger/file-map-loader";
import { MAX_INCLUDE_DEPTH } from "@/foundation/rustledger/include-depth";
import { toErrorResponse } from "@/server/error-middleware";
import { BadUserInputError } from "@/shared/errors";
import { committingRepo } from "./entry-move";
import { poolTasks } from "./pool-tasks";

const LIMIT = MAX_INCLUDE_DEPTH;

/**
 * `main.bean` and `depth` files below it, `c/f0.<ext>` …, each with one
 * transaction and an include of the next on its line 4.
 */
function chain(depth: number, ext: string): Record<string, string> {
  const files: Record<string, string> = {
    "main.bean": `2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Food USD\ninclude "c/f0.${ext}"\n`,
  };
  for (let n = 0; n < depth; n += 1) {
    files[`c/f${n}.${ext}`] =
      `2026-01-02 * "level ${n + 1}"\n  Expenses:Food  1.00 USD\n  Assets:Cash\n` +
      (n + 1 < depth ? `include "f${n + 1}.${ext}"\n` : "");
  }
  return files;
}

const refusal = (ext: string) =>
  `Includes nest too deep: include "f${LIMIT}.${ext}" at c/f${LIMIT - 1}.${ext}:4 opens c/f${LIMIT}.${ext} ${LIMIT + 1} levels below main.bean, past the limit of ${LIMIT}. Include the deeper files from a file nearer main.bean.`;

/**
 * What `read` refused with, as the error middleware answers it, and how many
 * tasks it handed the shared worker pool on the way.
 */
async function refused(read: () => Promise<unknown>) {
  const { value: error, tasks } = await poolTasks(() =>
    read().then(
      () => undefined,
      (caught: unknown) => caught,
    ),
  );
  ok(
    error instanceof BadUserInputError,
    `refused with a BadUserInputError, not ${String(error)}`,
  );
  return {
    ...toErrorResponse(error),
    tasks: Object.values(tasks).reduce((sum, count) => sum + count, 0),
  };
}

/** The raw engine's answer to a `.txt` chain of each depth, in one fresh thread. */
function rawEngine(depths: number[]): Promise<string[]> {
  const main = createRequire(__filename).resolve("@rustledger/wasm");
  const worker = new Worker(
    `
const { parentPort, workerData } = require("node:worker_threads");
const { readFileSync } = require("node:fs");
const { pathToFileURL } = require("node:url");
(async () => {
  const mod = await import(pathToFileURL(workerData.main).href);
  mod.initSync({ module: readFileSync(workerData.wasm) });
  const answers = [];
  for (const depth of workerData.depths) {
    const files = { "main.bean": 'include "c/f0.txt"\\n' };
    for (let n = 0; n < depth; n += 1) {
      files["c/f" + n + ".txt"] = n + 1 < depth ? 'include "f' + (n + 1) + '.txt"\\n' : "";
    }
    try {
      const ledger = mod.Ledger.fromFiles(files, "main.bean");
      answers.push(ledger.isValid() ? "loaded" : "invalid");
      ledger.free();
    } catch (error) {
      answers.push(String(error));
    }
  }
  return answers;
})().then(
  (answers) => parentPort.postMessage(answers),
  (error) => parentPort.postMessage([String(error)]),
);
`,
    {
      eval: true,
      execArgv: [],
      workerData: {
        main,
        wasm: join(dirname(main), "rustledger_wasm_bg.wasm"),
        depths,
      },
    },
  );
  return new Promise<string[]>((resolve, reject) => {
    worker.once("message", (answers: string[]) => {
      void worker.terminate();
      resolve(answers);
    });
    worker.once("error", reject);
  });
}

export async function verifyIncludeDepth(): Promise<void> {
  for (const ext of ["txt", "bean"]) {
    const params = { ledgerId: "synthetic/deep", userId: undefined };
    const atLimit = new LedgerDataService(
      committingRepo(chain(LIMIT, ext)).factory as never,
      {} as never,
    );
    strictEqual(
      JSON.stringify(await atLimit.getErrors(params)),
      "[]",
      `a .${ext} chain ${LIMIT} deep loads clean`,
    );
    strictEqual(
      (await atLimit.getSourceFiles(params)).length,
      LIMIT + 1,
      `a .${ext} chain ${LIMIT} deep loads every file`,
    );

    // The committed ledger one level deeper: every read is refused.
    const past = new LedgerDataService(
      committingRepo(chain(LIMIT + 1, ext)).factory as never,
      {} as never,
    );
    const read = await refused(() => past.getErrors(params));
    strictEqual(read.status, 400, `a .${ext} chain ${LIMIT + 1} deep: status`);
    strictEqual(read.body.error, refusal(ext), `a .${ext} chain ${LIMIT + 1} deep: words`);
    strictEqual(read.tasks, 0, `a .${ext} chain ${LIMIT + 1} deep: refused before a worker task`);

    // A write that would take the chain one level deeper: refused in preview.
    const last = `c/f${LIMIT - 1}.${ext}`;
    const files = chain(LIMIT + 1, ext);
    const write = await refused(() =>
      atLimit.checkProjectedErrors({
        ...params,
        overlays: [
          {
            path: last,
            content: Buffer.from(files[last]!).toString("base64"),
          },
          {
            path: `c/f${LIMIT}.${ext}`,
            content: Buffer.from(files[`c/f${LIMIT}.${ext}`]!).toString("base64"),
          },
        ],
        addedFiles: [`c/f${LIMIT}.${ext}`],
      }),
    );
    strictEqual(write.status, 400, `a write one .${ext} level deeper: status`);
    strictEqual(write.body.error, refusal(ext), `a write one .${ext} level deeper: words`);
  }
  console.log(
    `✓ a .txt or .bean include chain ${LIMIT} deep loads, and one level deeper is a 400 naming the include, read or previewed (w31-routine/462)`,
  );

  const [twice, files] = await rawEngine([2 * LIMIT, MAX_LEDGER_FILE_MAP_FILES]);
  strictEqual(
    twice,
    "loaded",
    `the raw engine loads a chain ${2 * LIMIT} deep, the deepest the limit hands it: lower MAX_INCLUDE_DEPTH below this engine's trap`,
  );
  ok(
    files !== "loaded",
    `the raw engine now loads a chain ${MAX_LEDGER_FILE_MAP_FILES} deep: MAX_INCLUDE_DEPTH and its README section can go (w31-routine/462)`,
  );
  console.log(
    `✓ the raw engine loads a chain ${2 * LIMIT} deep and still traps on one ${MAX_LEDGER_FILE_MAP_FILES} deep (${files}) (w31-routine/462)`,
  );
}
