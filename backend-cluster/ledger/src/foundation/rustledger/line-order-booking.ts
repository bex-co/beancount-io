import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  writtenPositions,
  type EntryPosition,
  type LineOrder,
  type PlacedEntries,
} from "./entry-positions";
import {
  PushScopes,
  splitIntoBlocks,
  withoutByteOrderMark,
} from "./source-slice";

/**
 * Beancount books one day's transactions by line number, whatever file each
 * is in. The engine books them file by file, the entry point's first, so a
 * sale in `main.bean` came before that day's purchase in an included file and
 * one of the two was refused, in a ledger that is right. Such days are booked
 * again from a file that lists their transactions by line.
 */

/** The key of that file: no path of a repository holds a NUL. */
const LINE_ORDER_KEY = "\0line-order";

type Refused = ReadonlySet<DirectiveJson>;

/** A line of that file, and where it is written. */
type Row = EntryPosition & { text: string };

/** Each account a directive posts lots to, with its day. */
const lotDays = (entry: DirectiveJson): string[] =>
  entry.type === "transaction"
    ? entry.postings.flatMap(({ account, cost }) =>
        cost ? `${entry.date}|${account}` : [],
      )
    : [];

/**
 * The days on which two files post lots to one account, to be booked by line.
 * `undefined` unless a transaction of `refused` is one of those: any other
 * ledger is booked once.
 */
export function lineOrderFor(
  { directives, positions, written }: PlacedEntries,
  refused: Refused,
): LineOrder | undefined {
  const refusedDays = [...refused].flatMap(lotDays);
  if (refusedDays.length === 0) return undefined;
  const filesOf = new Map<string, Set<string | undefined>>();
  for (const entry of directives) {
    for (const day of lotDays(entry)) {
      const of = filesOf.get(day) ?? new Set();
      filesOf.set(day, of.add(positions.get(entry)?.file));
    }
  }
  const inTwoFiles = (day: string) => filesOf.get(day)!.size > 1;
  if (!refusedDays.some(inTwoFiles)) return undefined;
  return new Map(
    [...filesOf.keys()].filter(inTwoFiles).map((day) => {
      const key = `${day.split("|", 1)[0]}|transaction`;
      const at = written.get(key)!;
      const places = at.map((_, place) => place);
      return [key, places.sort((a, b) => at[a]!.line - at[b]!.line)];
    }),
  );
}

/**
 * `files` with the transactions of the days of `order` written by line in a
 * file of their own, which the entry point includes, and blank where they
 * were, so that every other line keeps its place; and the rows of that file.
 */
export function writtenByLine(
  files: FileMap,
  entryPoint: string,
  order: LineOrder,
): { files: FileMap; rows: Row[] } {
  const positions = writtenPositions(files, entryPoint);
  const moved = [...order].flatMap(([key, places]) =>
    places.map((place) => positions.get(key)![place]!),
  );
  const reordered: FileMap = { ...files };
  const rowsAt = new Map<EntryPosition, Row[]>();
  for (const [file, entries] of Map.groupBy(moved, (at) => at.file)) {
    const starts = new Map(entries.map((at) => [at.line - 1, at]));
    const lines = files[file]!.split("\n");
    const scopes = new PushScopes();
    for (const block of splitIntoBlocks(withoutByteOrderMark(files[file]!))) {
      scopes.apply(block.text);
      const at = starts.get(block.startLine);
      if (at === undefined) continue;
      const text = block.text.split("\n");
      // Between the pushes open there, which end with their file.
      const pushes = scopes.openPushes();
      rowsAt.set(at, [
        ...pushes.map(({ push }) => ({ ...at, text: push })),
        ...text.map((line, below) => ({
          file,
          line: at.line + below,
          text: line,
        })),
        ...pushes.reverse().map(({ pop }) => ({ ...at, text: pop })),
      ]);
      lines.fill("", block.startLine, block.endLine);
    }
    reordered[file] = lines.join("\n");
  }
  const rows = moved.flatMap((at) => rowsAt.get(at) ?? []);
  reordered[LINE_ORDER_KEY] = rows.map(({ text }) => text).join("\n");
  reordered[entryPoint] += `\ninclude "/${LINE_ORDER_KEY}"\n`;
  return { files: reordered, rows };
}

/** `error`, of a run over {@link writtenByLine}, on its line as written. */
export function atItsLine(
  error: BeancountError,
  rows: readonly Row[],
): BeancountError {
  if (error.file !== LINE_ORDER_KEY) return error;
  const { file, line } = rows[(error.line ?? 1) - 1] ?? rows.at(-1)!;
  return { ...error, file, line, end_line: null };
}

/**
 * Whether the booking that refuses `again` is to be read, not the one that
 * refuses `first`: it refuses fewer transactions, or as many with the first of
 * them later, a trade refused now that the earlier ones count. A sale of more
 * than is held is refused in both, and keeps the error it had.
 */
export function refusesLess(again: Refused, first: Refused): boolean {
  if (again.size !== first.size) return again.size < first.size;
  const days = (refused: Refused) =>
    [...refused]
      .map(({ date }) => date)
      .sort()
      .join();
  return days(again) > days(first);
}
