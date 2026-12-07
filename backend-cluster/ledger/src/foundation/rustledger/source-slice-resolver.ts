import type { FileMap } from "@rustledger/wasm";
import { createBookedBlockParser } from "./booked-block-parser";
import { parseLedgerFilesInProcess, type LedgerSnapshot } from "./engine";
import { SOURCE_DATE } from "./source-date";
import { declarationRead } from "./stock-statements";
import { datedLineStop } from "./tag-lines";
import {
  entrySliceFromSourceLocation,
  findEntrySlice,
  type BlockParser,
  type DatedBlockIndexes,
  type EntrySlice,
} from "./source-slice";

const DATED_LINE_RE = new RegExp(String.raw`^${SOURCE_DATE}`, "u");

/**
 * Whether `location`'s line, in a file of `files`, starts no block of the
 * entry there: it starts with no date, or with a date whose directive stock
 * drops for a declaration later on the line, which is the entry (w31-routine/287).
 */
function startsNoBlock(
  files: FileMap,
  location: { filename: string; lineno: number },
): boolean {
  const source = files[location.filename];
  if (source === undefined) return false;
  let start = 0;
  for (let line = 1; line < location.lineno && start !== -1; line += 1) {
    start = source.indexOf("\n", start);
    if (start !== -1) start += 1;
  }
  if (start === -1) return false;
  const end = source.indexOf("\n", start);
  const line = source
    .slice(start, end === -1 ? source.length : end)
    .replace(/^\uFEFF/u, "");
  return (
    !DATED_LINE_RE.test(line) ||
    declarationRead(line, datedLineStop(line)) !== undefined
  );
}

/**
 * Resolve an entry ID to source using one marker-annotated FULL-ledger parse.
 *
 * Booking a reducing CostSpec (`-5 HOOL {}`) depends on inventory accumulated
 * from earlier directives, potentially in another included file. Re-parsing an
 * isolated block/file invents a different cost date and therefore a different
 * hash. The source-details probe carries the correctly-booked full-ledger ID to
 * the original filename/line, so it is the authoritative lookup.
 *
 * The isolated booked-block scan remains a compatibility fallback for invalid
 * ledgers where a complete source-details sidecar cannot be produced.
 */
export async function findEntrySliceWithFullLedger(
  files: FileMap,
  entryPoint: string,
  entryHash: string,
): Promise<EntrySlice | null> {
  return (
    await findEntrySlicesWithFullLedger(files, entryPoint, [entryHash])
  )[0];
}

/**
 * {@link findEntrySliceWithFullLedger} for a batch, from one parse and one
 * scan of each file. A batch delete resolved each entry with its own
 * full-ledger parse, about 65 ms apiece, so 1,000 entries overran the write
 * deadline and committed while answering "retry" (w1/237).
 */
export async function findEntrySlicesWithFullLedger(
  files: FileMap,
  entryPoint: string,
  entryHashes: readonly string[],
): Promise<(EntrySlice | null)[]> {
  let sourceDetails: LedgerSnapshot["sourceDetails"];
  try {
    sourceDetails = (
      await parseLedgerFilesInProcess(files, entryPoint, {
        includeSourceDetails: true,
      })
    ).sourceDetails;
  } catch {
    // Preserve the former best-effort behavior for ledgers that cannot complete
    // a full parse. The fallback is not authoritative for inventory reductions,
    // but can still resolve independent source-backed directives.
  }
  const indexes: DatedBlockIndexes = new Map();
  let parseBlock: BlockParser | undefined;
  const found: (EntrySlice | null)[] = [];
  for (const entryHash of entryHashes) {
    const location = sourceDetails?.[entryHash];
    // A directive stock's parser reads past an error on its line (`//
    // 2026-08-30 * …`, `#review 2026-08-30 * …`, `2026-08-29 balance … 49.75
    // USD 2026-08-30 * …`, w31-routine/269, w31-routine/285, w31-routine/287) has no block of its own
    // to write: the hash scan would find a byte-identical entry's block
    // instead, and the dated line's block holds the text stock dropped too.
    if (location !== undefined && startsNoBlock(files, location)) {
      found.push(null);
      continue;
    }
    const located =
      location === undefined
        ? null
        : entrySliceFromSourceLocation(files, location, indexes);
    if (located !== null) {
      found.push(located);
      continue;
    }
    parseBlock ??= await createBookedBlockParser();
    const fallback = findEntrySlice(files, entryPoint, entryHash, parseBlock);
    // Normalize `localOccurrence` to source-SHA occurrence semantics even when
    // the legacy hash scan found the block.
    found.push(
      fallback === null
        ? null
        : (entrySliceFromSourceLocation(
            files,
            { filename: fallback.file, lineno: fallback.startLine + 1 },
            indexes,
          ) ?? fallback),
    );
  }
  return found;
}
