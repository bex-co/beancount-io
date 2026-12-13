import {
  countLedgerDirectivesInProcess,
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "./engine";
import { filterDirectives } from "./directive-filter";
import { engineInstanceHealthy } from "./engine-health";
import { restoreDirectiveSourceLocations } from "./plugins/provenance";
import { findEntrySlicesWithFullLedger } from "./source-slice-resolver";
import type {
  RustledgerWorkerResponse,
  RustledgerWorkerTask,
} from "./rustledger-worker-protocol";

/**
 * One pool task, answered as `rustledger-worker.ts` answers it on its thread.
 * The pool's jest worker answers through it too (`rustledger-worker-pool.ts`).
 */
export async function runRustledgerWorkerTask(
  task: RustledgerWorkerTask,
): Promise<RustledgerWorkerResponse> {
  try {
    let value;
    if (task.kind === "parse") {
      value = await parseLedgerFilesInProcess(
        task.files,
        task.entryPoint,
        task.options,
      );
    } else if (task.kind === "query") {
      value = await queryLedgerFilesResultInProcess(
        task.files,
        task.entryPoint,
        task.query,
        task.options,
      );
    } else if (task.kind === "filter") {
      if (task.sourceLocations !== undefined) {
        restoreDirectiveSourceLocations(task.directives, task.sourceLocations);
      }
      // Return positions, not directives. postMessage structured-clones objects;
      // returning cloned directives would break identity-keyed entry IDs and
      // plugin provenance on the API thread.
      const selected = new Set(filterDirectives(task.directives, task.options));
      value = task.directives.flatMap((directive, index) =>
        selected.has(directive) ? [index] : [],
      );
    } else if (task.kind === "directive-count") {
      value = await countLedgerDirectivesInProcess(task.files, task.entryPoint);
    } else {
      value = await findEntrySlicesWithFullLedger(
        task.files,
        task.entryPoint,
        task.entryHashes,
      );
    }
    return { id: task.id, ok: true, value };
  } catch (error) {
    const response: RustledgerWorkerResponse = {
      id: task.id,
      ok: false,
      error: {
        name: error instanceof Error ? error.name : typeof error,
        message: error instanceof Error ? error.message : String(error),
        ...(error instanceof Error && error.stack
          ? { stack: error.stack }
          : {}),
      },
    };
    // A failed task may have left this thread's WASM instance poisoned (see
    // `engine-health.ts`). Answer THIS caller with its own error either way,
    // but flag the reply so the pool retires the slot as it processes the
    // response — the thread's own `exit` arrives too late to stop the next
    // `pump()` from reusing it. Probing before the reply keeps the decision on
    // the same turn as the failure, so no other task can be handed the
    // poisoned instance in between.
    return (await engineInstanceHealthy())
      ? response
      : { ...response, poisoned: true };
  }
}
