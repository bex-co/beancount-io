import type { FileMap } from "@rustledger/wasm";
import { assertIncludeDepth } from "./include-depth";
import { getRustledgerWorkerPool } from "./rustledger-worker-pool";
import type { EntrySlice } from "./source-slice";

/** Run source-block booking/matching off the API event loop. */
export async function findEntrySliceAsync(
  files: FileMap,
  entryPoint: string,
  entryHash: string,
): Promise<EntrySlice | null> {
  return (await findEntrySlicesAsync(files, entryPoint, [entryHash]))[0];
}

/**
 * {@link findEntrySliceAsync} for a batch, from one parse in one task. Its
 * includes nested too deep are refused before a worker is taken, as a parse's
 * are (`include-depth.ts`).
 */
export async function findEntrySlicesAsync(
  files: FileMap,
  entryPoint: string,
  entryHashes: string[],
): Promise<(EntrySlice | null)[]> {
  assertIncludeDepth(files, entryPoint);
  return getRustledgerWorkerPool().findEntrySlices(
    files,
    entryPoint,
    entryHashes,
  );
}
