import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { parentOf } from "./account-tree";
import { loadedFiles } from "./source-slice";

/** Where a dated directive starts in the source. */
export interface EntryPosition {
  file: string;
  /** One-based line of its header. */
  line: number;
}

export interface PlacedEntries {
  /** The directives in Beancount's order. */
  directives: DirectiveJson[];
  /** Where each directive the source writes starts. */
  positions: ReadonlyMap<DirectiveJson, EntryPosition>;
  /** Every dated header, per `date|type`, in load order. */
  written: ReadonlyMap<string, readonly EntryPosition[]>;
}

/**
 * The days booked by line (`line-order-booking.ts`), by `date|type`: their
 * entries' places in load order, in the order of their lines.
 */
export type LineOrder = ReadonlyMap<string, readonly number[]>;

/** Beancount's `SORT_ORDER`; every other directive sorts as a transaction. */
const TYPE_RANK: Partial<Record<DirectiveJson["type"], number>> = {
  open: -2,
  balance: -1,
  document: 1,
  close: 2,
};

const KEYWORD_TYPES: ReadonlySet<string> = new Set([
  "open",
  "close",
  "commodity",
  "pad",
  "balance",
  "note",
  "document",
  "event",
  "price",
  "query",
  "custom",
]);

const HEADER =
  /(?:^\uFEFF?|\n)(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ \t]*([a-z]+|\S)/gu;

/** The position of every dated header, per `date|type`, in load order. */
export function writtenPositions(
  files: FileMap,
  entryPoint: string,
): Map<string, EntryPosition[]> {
  const positions = new Map<string, EntryPosition[]>();
  for (const file of loadedFiles(files, entryPoint)) {
    const source = files[file]!;
    let line = 1;
    let counted = 0;
    for (const match of source.matchAll(HEADER)) {
      const start = match.index + (match[0].startsWith("\n") ? 1 : 0);
      for (
        let at = source.indexOf("\n", counted);
        at !== -1 && at < start;
        at = source.indexOf("\n", at + 1)
      ) {
        line += 1;
      }
      counted = start;
      const [, year, month, day, keyword] = match;
      const date = `${year}-${month!.padStart(2, "0")}-${day!.padStart(2, "0")}`;
      const key = `${date}|${KEYWORD_TYPES.has(keyword!) ? keyword : "transaction"}`;
      const written = positions.get(key);
      if (written === undefined) positions.set(key, [{ file, line }]);
      else written.push({ file, line });
    }
  }
  return positions;
}

/**
 * The engine's directives in Beancount's order, a day by directive type and
 * then by line, with the place each is written at. The engine groups a day by
 * type and file instead, so an account's running balance read otherwise than
 * the file.
 *
 * The engine gives a directive no position. It lists one day's directives of
 * one type in load order, or by line on a day of `order`, so each takes the
 * next header of its date and type.
 * Where their number differs (a plugin added one, or one did not parse), those
 * directives have no position and follow the day's others of their rank.
 */
export function placeEntries(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
  order?: LineOrder,
): PlacedEntries {
  const written = writtenPositions(files, entryPoint);
  const byKey = new Map<string, DirectiveJson[]>();
  for (const directive of directives) {
    const key = `${directive.date}|${directive.type}`;
    const group = byKey.get(key);
    if (group === undefined) byKey.set(key, [directive]);
    else group.push(directive);
  }
  const positions = new Map<DirectiveJson, EntryPosition>();
  for (const [key, group] of byKey) {
    const at = written.get(key);
    if (at?.length !== group.length) continue;
    const places = order?.get(key);
    group.forEach((directive, index) =>
      positions.set(directive, at[places?.[index] ?? index]!),
    );
  }
  const line = (directive: DirectiveJson) =>
    positions.get(directive)?.line ?? Infinity;
  const sorted = [...directives].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const rank = (TYPE_RANK[a.type] ?? 0) - (TYPE_RANK[b.type] ?? 0);
    if (rank !== 0) return rank;
    const [left, right] = [line(a), line(b)];
    return left === right ? 0 : left < right ? -1 : 1;
  });
  return { directives: sorted, positions, written };
}

/** The engine's codes for a transaction it could not book. */
const BOOKING_CODES: ReadonlySet<string> = new Set([
  "BOOK",
  "E3002",
  "E4001",
  "E4002",
  "E4003",
]);

/** Whether an error says that a transaction could not be booked. */
export const isBookingError = ({ code }: BeancountError): boolean =>
  code != null && BOOKING_CODES.has(code);

/** The engine's words for two blank amounts, which it may have filled in. */
const TWO_BLANK = /has no currency to interpolate in$/u;

/** The date and narration a booking error's message ends with, unescaped. */
const NAMED_ENTRY = /\((\d{4}-\d\d-\d\d), "(.*)"\)$/su;

/**
 * The transactions the engine could not book: those its errors are placed in,
 * or name where they have no position, and any it left a posting of without an
 * amount. It lists them, so no report may count them. `dropped` are the ones
 * with two blank amounts, which Beancount leaves out of its entries.
 */
export function unbookedEntries(
  { directives, positions }: PlacedEntries,
  errors: readonly BeancountError[],
): { unbooked: Set<DirectiveJson>; dropped: Set<DirectiveJson> } {
  const unbooked = new Set<DirectiveJson>();
  const dropped = new Set<DirectiveJson>();
  const transactions = directives.filter(
    (directive) => directive.type === "transaction",
  );
  for (const transaction of transactions) {
    const blank = transaction.postings.filter(({ units }) => units == null);
    if (blank.length > 0) unbooked.add(transaction);
    if (blank.length > 1) dropped.add(transaction);
  }
  const byFile = Map.groupBy(
    transactions.filter((entry) => positions.has(entry)),
    (entry) => positions.get(entry)!.file,
  );
  for (const error of errors) {
    if (!isBookingError(error)) continue;
    // A file's transactions sorted by date, not line: the nearest above.
    let found: DirectiveJson | undefined;
    for (const entry of byFile.get(error.file ?? "") ?? []) {
      const { line } = positions.get(entry)!;
      if (
        line <= (error.line ?? 0) &&
        (found === undefined || line > positions.get(found)!.line)
      ) {
        found = entry;
      }
    }
    const refuse = (entry: DirectiveJson) => {
      unbooked.add(entry);
      if (TWO_BLANK.test(error.message)) dropped.add(entry);
    };
    const named = NAMED_ENTRY.exec(error.message);
    if (named === null) {
      if (found !== undefined) refuse(found);
      continue;
    }
    const names = (entry: DirectiveJson) =>
      entry.type === "transaction" &&
      entry.date === named[1] &&
      (entry.narration ?? "") === named[2];
    if (found !== undefined && names(found)) refuse(found);
    else transactions.filter(names).forEach(refuse);
  }
  return { unbooked, dropped };
}

/** Whether an error is in one of `entries`: the header above its line is theirs. */
export function isPlacedIn(
  entries: ReadonlySet<DirectiveJson>,
  { positions, written }: PlacedEntries,
): (error: BeancountError) => boolean {
  if (entries.size === 0) return () => false;
  const theirs = new Set([...entries].map((entry) => positions.get(entry)));
  const headers = [...written.values()].flat().sort((a, b) => a.line - b.line);
  return ({ file, line }) => {
    const above = headers.findLast(
      (at) => at.file === file && at.line <= (line ?? 0),
    );
    return above !== undefined && theirs.has(above);
  };
}

/**
 * Whether any of `transactions` posts to an account with a `pad`, or to one
 * below it, whose postings the pad counts too.
 */
export function postsToPadded(
  transactions: ReadonlySet<DirectiveJson>,
  directives: readonly DirectiveJson[],
): boolean {
  if (transactions.size === 0) return false;
  const padded = new Set<string>();
  for (const directive of directives) {
    if (directive.type === "pad") padded.add(directive.account);
  }
  for (const entry of transactions) {
    if (entry.type !== "transaction") continue;
    for (const { account } of entry.postings) {
      for (let name = account; name !== ""; name = parentOf(name)) {
        if (padded.has(name)) return true;
      }
    }
  }
  return false;
}
