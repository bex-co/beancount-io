import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { withCustomStringsRead } from "./custom-strings";
import { deepExpressions } from "./deep-expressions";
import { loadRustledger, type RustledgerModule } from "./loader";
import { withPostingCommentsIndented } from "./posting-comments";
import { withRepeatedHeaderTagsBlank } from "./repeated-header-tags";
import { withStrayCarriageReturnsAsSpaces } from "./stray-carriage-returns";

export type BookedBlockParser = (text: string) => DirectiveJson[];

const BLOCK_ENTRY_POINT = "__source_slice_block__.bean";

/**
 * Build a synchronous parser for source-slice reconciliation that runs the
 * same booking phase as a full ledger parse. `mod.parse()` only produces raw
 * CostSpecs, so total (`{{...}}`) and compound (`{N # M}`) costs hash
 * differently from the booked directives returned by `Ledger.fromFiles()`.
 *
 * Every short-lived WASM ledger is released before the parser returns.
 */
export function bookedBlockParserFromModule(
  mod: Pick<RustledgerModule, "Ledger">,
): BookedBlockParser {
  return (text: string): DirectiveJson[] => {
    // A number expression nested past the engine's stack would overflow it,
    // and the full parse drops its directive (w31-routine/293).
    if (deepExpressions(text).length > 0) return [];
    // Each stray `\r` read as the space stock reads it as (w31-routine/347), each
    // comment or key under a posting that would end its metadata indented
    // into it (w31-routine/348), and each repeat of a header's tag or link blank
    // (w31-routine/417), as the full parse reads them.
    const files: FileMap = {
      [BLOCK_ENTRY_POINT]: withRepeatedHeaderTagsBlank(
        withPostingCommentsIndented(withStrayCarriageReturnsAsSpaces(text)),
      ),
    };
    const ledger = mod.Ledger.fromFiles(files, BLOCK_ENTRY_POINT);
    try {
      // Read as the full parse reads them, so a custom entry whose values
      // escape a character hashes to its entry ID (w31-routine/262).
      return withCustomStringsRead(ledger.getDirectives());
    } finally {
      ledger.free();
    }
  };
}

/** Load rustledger once, then return the booked per-block parser. */
export async function createBookedBlockParser(): Promise<BookedBlockParser> {
  return bookedBlockParserFromModule(await loadRustledger());
}
