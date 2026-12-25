/**
 * A parse that outgrows its worker's heap limit fails alone: the worker ends,
 * the process and its other requests go on, and the pool's next task gets a new
 * worker. Drives the real worker thread, which jest does not use.
 *
 * The ledger is 1 MB of text, one long narration that `amortize_over` copies
 * 600 times, so its result is several times the limit.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { setFlagsFromString } from "node:v8";
import {
  createNodeWorker,
  RustledgerWorkerPool,
} from "@/foundation/rustledger";

const LEDGER = `plugin "fava.plugins.amortize_over"
1970-01-01 open Assets:Prepaid USD
1970-01-01 open Expenses:Insurance USD
1970-01-01 * "${"n".repeat(1_000_000)}"
  amortize_months: 600
  Assets:Prepaid  -600.00 USD
  Expenses:Insurance  600.00 USD
`;

export async function verifyWorkerHeapLimit(): Promise<void> {
  // As when the process was started with a larger heap, which V8 would
  // otherwise give every worker too.
  setFlagsFromString("--max-old-space-size=8192");
  const pool = new RustledgerWorkerPool({
    workerCount: 1,
    // As in production: the pool's own default differs under jest only.
    workerFactory: createNodeWorker,
  });
  try {
    const failure: unknown = await pool
      .parse({ "main.bean": LEDGER }, "main.bean")
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    const reason = (
      failure as { metadata?: { originalMessage?: string } } | undefined
    )?.metadata?.originalMessage;
    if (reason?.includes("reaching memory limit") !== true) {
      throw new Error(
        `a parse past the worker's heap limit did not end its worker: ${String(reason ?? failure)}`,
      );
    }
    // Throws unless a new worker parses its ledger.
    await pool.warmup();
    console.log(
      "✓ a parse past its worker's heap limit fails alone, and the next one gets a new worker",
    );
  } finally {
    await pool.close();
  }
}
