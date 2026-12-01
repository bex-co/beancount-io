import type { FileMap } from "@rustledger/wasm";
import { looksLikeMetaLiteral } from "./journal-serialize";
import { sourceDateOf } from "./source-date";
import { endsInsideString, loadedFiles } from "./source-slice";

/**
 * Which number- and date-shaped metadata values the source writes in quotes
 * (w31/179).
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
 */
export type QuotedMetaLookup = (
  date: string,
  key: string,
  value: string,
) => boolean | undefined;

const QUOTED = 1;
const BARE = 2;

/** A quoted value that starts like a number or a date: worth indexing. */
const QUOTED_LITERAL_SHAPE = /:[ \t]*"-?\d/u;
/** An entry's or a posting's metadata line: its key and what follows. */
const META_LINE = /^[ \t]+([a-z][A-Za-z0-9_-]+):[ \t]*(.*)$/u;
/** A `pushmeta` statement: its key and value. */
const PUSHMETA_LINE = /^pushmeta[ \t]+([a-z][A-Za-z0-9_-]+):[ \t]*(.*)$/u;
/** A whole quoted value with no escape in it, or a bare one. */
const VALUE = /^(?:"([^"\\]*)"|([^\s";]+))/u;

/**
 * The lookup for the files `entryPoint` loads, or `undefined` when none of
 * them quotes a value that starts like a number or a date, so every value is
 * guessed as before.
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
  const note = (map: Map<string, number>, at: string, flag: number) =>
    map.set(at, (map.get(at) ?? 0) | flag);
  const valueOf = (text: string) => {
    const match = VALUE.exec(text);
    if (match === null) return undefined;
    const value = match[1] ?? match[2]!;
    if (!looksLikeMetaLiteral(value)) return undefined;
    return { value, flag: match[1] === undefined ? BARE : QUOTED };
  };

  for (const source of sources) {
    let date: string | undefined;
    let inside = false;
    for (const line of source.split("\n")) {
      const startsInside = inside;
      inside = endsInsideString(line, startsInside);
      // A line of a multi-line string is its text, not a key.
      if (startsInside) continue;
      if (line[0] !== " " && line[0] !== "\t") {
        if (line.trim() === "" || line[0] === ";") continue;
        date = sourceDateOf(line);
        const pushed = date === undefined ? PUSHMETA_LINE.exec(line) : null;
        const value = pushed ? valueOf(pushed[2]!) : undefined;
        if (value) note(anyDate, `${pushed![1]}\0${value.value}`, value.flag);
        continue;
      }
      if (date === undefined) continue;
      const meta = META_LINE.exec(line);
      const value = meta ? valueOf(meta[2]!) : undefined;
      if (!value) continue;
      note(byDate, `${date}\0${meta![1]}\0${value.value}`, value.flag);
      note(anyDate, `${meta![1]}\0${value.value}`, value.flag);
    }
  }

  return (date, key, value) => {
    const flags =
      byDate.get(`${date}\0${key}\0${value}`) ??
      anyDate.get(`${key}\0${value}`);
    if (flags === QUOTED) return true;
    if (flags === BARE) return false;
    return undefined;
  };
}
