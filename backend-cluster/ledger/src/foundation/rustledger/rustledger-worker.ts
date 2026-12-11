import { isMainThread, parentPort } from "node:worker_threads";
import { runRustledgerWorkerTask } from "./rustledger-worker-task";
import type { RustledgerWorkerTask } from "./rustledger-worker-protocol";

if (isMainThread || !parentPort) {
  throw new Error("rustledger-worker must run inside a worker thread");
}
const port = parentPort;

port.on("message", async (task: RustledgerWorkerTask) => {
  const response = await runRustledgerWorkerTask(task);
  port.postMessage(response);
  if (!response.ok && response.poisoned) {
    // Yield once so the reply flushes before the thread goes away. The pool
    // has already retired the slot by then; this just releases the thread.
    setImmediate(() => process.exit(1));
  }
});
