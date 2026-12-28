import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { bodyLines, indexBlocks, NOT_POSTING } from "./block-index";
import { looksLikeMetaLiteral } from "./journal-serialize";
import { decodeStringLiteral } from "./plugins/collect-plugins";
import { getDirectiveSourceLocation } from "./plugins/provenance";
import { sourceDateOf } from "./source-date";
import {
  loadedFiles,
  PushScopes,
  splitIntoBlocks,
  type PushScope,
  withoutByteOrderMark,
} from "./source-slice";
import { withStockLines } from "./stock-lines";
import { stockRefusesStatement } from "./stock-statements";

/** A posting line's account, after its flag if it has one. */
const POSTING = /^\s+(?:[*!&#?%]\s*|[PSTCURM]\s+)?(\S+)/u;

/**
 * Which number- and date-shaped metadata values the source writes in quotes
 * (w31-routine/179).
 *
 * The engine's wire flattens Number and Date metadata to strings, so a parsed
 * `ref: "00123"` and `ref: 00123` both arrive as text, and `directiveToText`
 * writes a number- or date-shaped one bare. BQL over that re-rendered stream
 * (a ledger with a `pad`, and the other cases `queryLedgerFilesResultInProcess`
 * lists) then read `"00123"` as the number 123 and `"2025-03-01"` as a date,
 * and a filter on the text the ledger holds matched nothing.
 *
 * Entries on this path carry no source line, so the source is indexed by the
 * date of the entry a value is written in, its key and the value. A value
 * written in quotes on that date is quoted again, and one written bare is
 * guessed as before. A value an entry takes from `pushmeta`, or a plugin
 * copies to another date, is looked up by key and value alone. Where both
 * spellings of one value meet, it is guessed.
 *
 * A value written as a tag (`po: #0007`) is text too (w31-routine/414): stock holds
 * the `str` after the `#`, and the engine hands over that text without it.
 */
export type QuotedMetaLookup = (
  date: string,
  key: string,
  value: string,
) => boolean | undefined;

const QUOTED = 1;
const BARE = 2;

/**
 * A quoted (plain or Beancount-escaped) or tag value that starts like a number
 * or a date: index it (w31-routine/179, w31-routine/414, w31-routine/565).
 */
const QUOTED_LITERAL_SHAPE = /:[ \t\r]*(?:"-?[\\\d]|#-?\d)/u;
/** An entry's or a posting's metadata line: its key and what follows. */
const META_LINE = withStockLines(
  /^[ \t]+([a-z][A-Za-z0-9_-]+):[ \t]*(.*)\r?$/u,
);
/** A `pushmeta` statement: its key and value. */
const PUSHMETA_LINE = withStockLines(
  /^pushmeta[ \t]+([a-z][A-Za-z0-9_-]+):[ \t]*(.*)\r?$/u,
);
/**
 * A double-quoted string (with Beancount escapes), a tag's text (stock's
 * lexer reads a tag as `#[A-Za-z0-9\-_/.]+`), or a bare value.
 */
const VALUE = /^(?:"((?:[^"\\]|\\[^\n])*)"|#([A-Za-z0-9_/.-]+)|([^\s";]+))/u;

/**
 * The lookup for the files `entryPoint` loads, or `undefined` when none of
 * them quotes or tags a value that starts like a number or a date, so every
 * value is guessed as before.
 */
export function quotedMetaInSource(
  files: FileMap,
  entryPoint: string,
): QuotedMetaLookup | undefined {
  const sources = loadedFiles(files, entryPoint).map((file) => files[file]!);
  if (!sources.some((source) => QUOTED_LITERAL_SHAPE.test(source))) {
    return undefined;
  }
  const byDate = new Map<string, number>();
  const anyDate = new Map<string, number>();
  let hasQuoted = false;
  const note = (map: Map<string, number>, at: string, flag: number) =>
    map.set(at, (map.get(at) ?? 0) | flag);
  const valueOf = (text: string) => {
    const match = VALUE.exec(text);
    if (match === null) return undefined;
    const value =
      match[1] !== undefined
        ? match[1].includes("\\")
          ? decodeStringLiteral(match[1])
          : match[1]
        : (match[2] ?? match[3]!);
    if (!looksLikeMetaLiteral(value)) return undefined;
    return { value, flag: match[3] === undefined ? QUOTED : BARE };
  };

  for (const source of sources) {
    for (const block of splitIntoBlocks(withoutByteOrderMark(source))) {
      if (!block.isDated) {
        const firstLine = block.text.split("\n", 1)[0]!;
        const pushed = PUSHMETA_LINE.exec(firstLine);
        if (pushed === null || stockRefusesStatement(firstLine)) continue;
        const value = valueOf(pushed[2]!);
        if (!value) continue;
        if (value.flag === QUOTED) hasQuoted = true;
        note(anyDate, `${pushed[1]}\0${value.value}`, value.flag);
        continue;
      }
      const date = sourceDateOf(block.text);
      if (date === undefined) continue;
      for (const { text } of bodyLines(block)) {
        const meta = META_LINE.exec(text);
        const value = meta ? valueOf(meta[2]!) : undefined;
        if (!value) continue;
        if (value.flag === QUOTED) hasQuoted = true;
        note(byDate, `${date}\0${meta![1]}\0${value.value}`, value.flag);
        note(anyDate, `${meta![1]}\0${value.value}`, value.flag);
      }
    }
  }

  if (!hasQuoted) return undefined;

  return (date, key, value) => {
    const flags =
      byDate.get(`${date}\0${key}\0${value}`) ??
      anyDate.get(`${key}\0${value}`);
    if (flags === QUOTED) return true;
    if (flags === BARE) return false;
    return undefined;
  };
}

/**
 * The text a metadata value of `directive` is written as, from its first
 * character after the key's colon: on the entry, or with `account` under a
 * posting of that account. `undefined` where the source does not say.
 */
export type WrittenMeta = (
  directive: DirectiveJson,
  key: string,
  account?: string,
) => string | undefined;

/**
 * Where a value the wire gives as text is written (w31-routine/345): Python's
 * `link_documents` takes a `document*` value only when it is a `str`, and a
 * bare `1001` or `2026-01-04` is a `Decimal` or a date that the engine hands
 * over as text too.
 *
 * Read on the key's own line in the directive's block: before its first
 * posting for the entry, under the posting for `account` (Beancount gives a
 * key written after a posting to that posting). An entry's key the block does
 * not write comes from the `pushmeta` open at the block, as its file's
 * stacks stand there.
 */
export function writtenMetaInSource(files: FileMap): WrittenMeta {
  const index = indexBlocks(files, withoutByteOrderMark);
  const pushed = new Map<string, Map<number, PushScope["meta"]>>();
  const pushedAt = (file: string, startLine: number) => {
    let scopes = pushed.get(file);
    if (scopes === undefined) {
      scopes = new Map();
      const stacks = new PushScopes();
      for (const block of index.blocks(file)) {
        if (stacks.apply(block.text)) continue;
        const { meta } = stacks.snapshot();
        if (meta.length > 0) scopes.set(block.startLine, meta);
      }
      pushed.set(file, scopes);
    }
    return scopes.get(startLine);
  };

  return (directive, key, account) => {
    const at = getDirectiveSourceLocation(directive);
    const block =
      at === undefined ? undefined : index.at(at.filename, at.lineno);
    if (at === undefined || block === undefined) return undefined;
    let posting: string | undefined;
    let inPostings = false;
    for (const { text } of bodyLines(block)) {
      // `$` stops short of a CRLF ending's `\r`.
      const meta = META_LINE.exec(text.trimEnd());
      if (meta === null) {
        if (text.trim() !== "" && !NOT_POSTING.test(text)) {
          inPostings = true;
          posting = POSTING.exec(text)?.[1];
        }
      } else if (
        meta[1] === key &&
        (account === undefined ? !inPostings : posting === account)
      ) {
        return meta[2]!;
      }
    }
    if (account !== undefined) return undefined;
    return pushedAt(at.filename, block.startLine)?.find(
      ([pushedKey]) => pushedKey === key,
    )?.[1];
  };
}
