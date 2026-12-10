import type { BeancountError, FileMap } from "@rustledger/wasm";
import { indexBlocks } from "./block-index";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { stockLoadOrder } from "./source-slice";

/** The engine's error at each `open` of an account after its first (E1002). */
const ALREADY_OPEN =
  /^Account (\S+) is already open \(opened on \d{4}-\d{2}-\d{2}\)$/u;
/** The engine's error at each `close` of an account after its first (E1003). */
const ALREADY_CLOSED = /^Account (\S+) already closed$/u;
/** A written `open` or `close`, its date any spelling the lexer reads. */
const OPEN_OR_CLOSE = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t]+(open|close)[ \t]+(\S+)`,
  "u",
);

/** One written copy, where Beancount's `entry_sortkey` places it. */
interface Copy {
  file: string;
  line: number;
  date: string;
  /** Its file's place in stock's load order. */
  rank: number;
}

/** What a located error repeats: `open` or `close`, and the account. */
function repeated(error: BeancountError): string | undefined {
  if (error.file === null || error.line === null) return undefined;
  const open = ALREADY_OPEN.exec(error.message);
  if (open !== null) return `open\u0000${open[1]}`;
  const closed = ALREADY_CLOSED.exec(error.message);
  return closed === null ? undefined : `close\u0000${closed[1]}`;
}

/**
 * Puts the engine's errors for a second `open` or `close` of an account on the
 * copy bean-check flags. Beancount sorts a day's entries by line, then in the
 * order it loaded their files (`entry_sortkey`), whatever file they are in,
 * keeps an account's first open and first close and reports each later one
 * ("Duplicate open directive for …"). The engine keeps the first it loads, so
 * with one day's copies in two files it flagged the copy in `main.bean` where
 * an included file's sat on a lower line, and lines written above the earlier
 * copy moved the error between files (w31-routine/374).
 *
 * The error on stock's first copy moves to the copy the engine kept, when the
 * engine flagged every copy but one and the two are of one day: their
 * message, which names the first open's date, is then the same. The wording
 * is the engine's.
 */
export function locateRepeatedOpenCloseErrors(
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const flagged = new Map<string, BeancountError[]>();
  for (const error of errors) {
    const key = repeated(error);
    if (key === undefined) continue;
    const raised = flagged.get(key);
    if (raised === undefined) flagged.set(key, [error]);
    else raised.push(error);
  }
  if (flagged.size === 0) return [...errors];

  const index = indexBlocks(files);
  const copies = new Map<string, Copy[]>();
  stockLoadOrder(files, entryPoint).forEach((file, rank) => {
    for (const block of index.blocks(file)) {
      if (!block.isDated) continue;
      const header = OPEN_OR_CLOSE.exec(block.text);
      if (header === null) continue;
      const key = `${header[1]}\u0000${header[2]}`;
      if (!flagged.has(key)) continue;
      const copy: Copy = {
        file,
        line: block.startLine + 1,
        date: sourceDateOf(block.text)!,
        rank,
      };
      const written = copies.get(key);
      if (written === undefined) copies.set(key, [copy]);
      else written.push(copy);
    }
  });

  const moved = new Map<BeancountError, Copy>();
  const hints = new Map<BeancountError, string>();
  for (const [key, raised] of flagged) {
    const written = (copies.get(key) ?? []).sort(
      (a, b) =>
        (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
        a.line - b.line ||
        a.rank - b.rank,
    );
    if (raised.length !== written.length - 1) continue;
    const at = raised.map((error) =>
      written.findIndex(
        (copy) => copy.file === error.file && copy.line === error.line,
      ),
    );
    if (at.includes(-1) || new Set(at).size !== at.length) continue;
    const kept = written.findIndex((_, copy) => !at.includes(copy));
    const first = at.indexOf(0);
    const original = written[0]!;
    if (first !== -1) {
      if (written[kept]!.date !== original.date) continue;
      moved.set(raised[first]!, written[kept]!);
    }
    if (key.startsWith("open\u0000")) {
      const account = key.slice("open\u0000".length);
      for (const error of raised) {
        if (error.code === "E1002" && error.hint == null) {
          hints.set(
            error,
            `Delete the duplicate open for ${account}. The first is on line ${original.line} of "${original.file}".`,
          );
        }
      }
    }
  }
  if (moved.size === 0 && hints.size === 0) return [...errors];
  return errors.map((error) => {
    const to = moved.get(error);
    const hint = hints.get(error);
    if (to === undefined && hint === undefined) return error;
    return {
      ...error,
      ...(to === undefined ? {} : { file: to.file, line: to.line }),
      hint: hint ?? error.hint,
    };
  });
}
