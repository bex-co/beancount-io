import { createHash } from "node:crypto";
import type { RustledgerWorkerTask } from "./rustledger-worker-protocol";

/**
 * Names what a task leaves cached in its worker, so the next task that can use
 * it goes to the same thread. Task kinds cache separately, so each has its own
 * key, and one page's report and query still run side by side.
 *
 * Files count by path and length, not content: this only picks a worker, whose
 * own caches compare the content, so a collision costs a parse at most.
 * `undefined` for a task that leaves nothing behind.
 */
export function workerAffinityKey(
  task: RustledgerWorkerTask,
): string | undefined {
  // Counts are cached on the API thread (`countLedgerDirectives`).
  if (task.kind === "filter" || task.kind === "directive-count") {
    return undefined;
  }
  const hash = createHash("sha256");
  const variant =
    task.kind === "parse"
      ? [task.options.applyTsPlugins, task.options.includeSourceDetails]
      : [];
  hash.update(JSON.stringify([task.kind, task.entryPoint, ...variant]));
  for (const path of Object.keys(task.files).sort()) {
    hash.update(JSON.stringify([path, task.files[path].length]));
  }
  return hash.digest("hex");
}
