import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import type { StockBookedLots, TakenLot } from "./booked-units";
import { DATED_HEADER_TOKEN, SOURCE_DATE, sourceDateOf } from "./source-date";
import { withStockLines } from "./stock-lines";
import { refusedLineStop } from "./tag-lines";
import { blockFinder } from "./total-rounding";

/**
 * A sale's lots as stock books them, in the snapshot (w31-routine/333).
 *
 * Stock's `booking_method.py` books a sale that takes a whole lot at the
 * lot's units, `-match.units` or `min(abs(lot), remaining)` with the lot
 * first, so `-3.0 QAR16 {}` that takes a `2` lot and a `1` lot books `-2` and
 * `-1`. It lists the lots of a `STRICT` or `STRICT_WITH_SIZE` sale that
 * takes them all in the order its inventory holds them, the order the
 * account took them, and a `FIFO`, `LIFO` or `HIFO` sale's sorted by date or
 * cost, ties in that order. rustledger 0.24.0 books a lot the sale empties at
 * what is left of the written units (`-2.0`) and lists a `STRICT` sale's lots
 * by date. So after `2 QAR16 {110 USD, 2026-09-03}` was bought and then
 * `1 QAR16 {100 USD, 2026-09-02}` moved in, `-3.0 QAR16 {} @ 120 USD` read
 * `-1 {100}`, `-2.0 {110}` in BQL, the journal, Entry Context and capital
 * gains, where `bean-query`, `bea` and Fava read `-2 {110}`, `-1 {100}`.
 *
 * {@link withStockBookedLots} writes the units and order stock books into
 * the snapshot, once, so every reader of it sees them, and BQL reads its
 * stream whenever {@link sourceMayRebookLots} finds a ledger where they may
 * differ. Balances do not move: a lot's units are the same number, and a
 * sale's lots stay together. Remove this when the engine books a whole lot
 * at its units and lists a sale's lots as stock does;
 * `scripts/stock-lot-order.ts` shows when.
 */

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

const byTaken = (a: TakenLot, b: TakenLot) => a.taken - b.taken;
const byDate = (a: TakenLot, b: TakenLot) =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : 0;

/**
 * The order stock lists a sale's lots in: `_booking_method_xifo` sorts the
 * lots by date, by date backwards or by cost, highest first, and keeps the
 * inventory's order among ties (Python's sort is stable, `reverse` too); a
 * `STRICT` total match keeps the inventory's order.
 */
function stockComparator(method: string) {
  switch (method) {
    case "FIFO":
      return (a: TakenLot, b: TakenLot) => byDate(a, b) || byTaken(a, b);
    case "LIFO":
      return (a: TakenLot, b: TakenLot) => byDate(b, a) || byTaken(a, b);
    case "HIFO":
      return (a: TakenLot, b: TakenLot) =>
        (b.perUnit.comparedTo(a.perUnit) ?? 0) || byTaken(a, b);
    default:
      return byTaken;
  }
}

/** `lots` in stock's order, or `null` when they already are. */
function sorted(lots: readonly TakenLot[]): TakenLot[] | null {
  const order = [...lots].sort(stockComparator(lots[0]!.method));
  return order.every((lot, at) => lot === lots[at]) ? null : order;
}

/**
 * Whether consecutive postings of one account and commodity, which the
 * engine may have split one sale into, are listed otherwise than stock lists
 * them. Only then is the text read, to tell one sale from two lines.
 */
function mayReorder(taken: readonly TakenLot[]): boolean {
  let run: TakenLot[] = [];
  for (const lot of [...taken, undefined]) {
    const last = run.at(-1);
    if (
      lot !== undefined &&
      last !== undefined &&
      lot.index === last.index + 1 &&
      lot.holding === last.holding
    ) {
      run.push(lot);
      continue;
    }
    if (run.length > 1 && sorted(run) !== null) return true;
    run = lot === undefined ? [] : [lot];
  }
  return false;
}

/**
 * `directive`'s postings with each sale the engine split across lots listed
 * in stock's order, or `null` when none moves. A sale is the postings of one
 * written line (`written`), every one of which took a lot.
 */
function stockLotOrder(
  directive: Transaction,
  taken: readonly TakenLot[],
  written: (directive: Transaction) => { lines: readonly unknown[] } | null,
): Posting[] | null {
  if (!mayReorder(taken)) return null;
  const lines = written(directive)?.lines;
  if (lines === undefined) return null;
  const byIndex = new Map(taken.map((lot) => [lot.index, lot]));
  const postings = [...directive.postings];
  let moved = false;
  for (let start = 0; start < postings.length;) {
    let end = start + 1;
    while (end < postings.length && lines[end] === lines[start]) end += 1;
    const sale: TakenLot[] = [];
    for (let index = start; index < end; index += 1) {
      const lot = byIndex.get(index);
      if (lot !== undefined) sale.push(lot);
    }
    const order = sale.length === end - start ? sorted(sale) : null;
    order?.forEach((lot, at) => {
      postings[start + at] = directive.postings[lot.index]!;
    });
    moved ||= order !== null;
    start = end;
  }
  return moved ? postings : null;
}

/**
 * Writes the units and order stock books each sale's lots at into the
 * transactions `lots` names, in place (w31-routine/333), and says whether a posting
 * changed. `lots` is `stockBookedLots` on the stream they are in. Each
 * posting keeps its object, so the marks on it follow. Run before
 * `withStockPostingOrder`, which finds a sale's lots by its written line.
 */
export function withStockBookedLots(
  lots: StockBookedLots,
  files: FileMap,
  entryPoint: string,
): boolean {
  let find: ReturnType<typeof blockFinder> | undefined;
  const reordered = new Map<Transaction, Posting[]>();
  for (const [directive, taken] of lots.taken) {
    const postings = stockLotOrder(directive as Transaction, taken, (sale) =>
      (find ??= blockFinder(files, entryPoint))(sale),
    );
    if (postings !== null) reordered.set(directive as Transaction, postings);
  }
  for (const [directive, booked] of lots.units) {
    const { postings } = directive as Transaction;
    for (const [index, units] of booked) {
      postings[index]!.units = { ...units };
    }
  }
  for (const [directive, postings] of reordered) {
    directive.postings = postings;
  }
  return lots.units.size > 0 || reordered.size > 0;
}

/**
 * A posting line at cost: the text before its cost spec, the spec (allowing
 * double-brace total costs and quoted labels), and its closing brace when on
 * the same line. A metadata line starts in lower case.
 */
const AT_COST = withStockLines(
  /^[ \t]+(?:\S{1,2}[ \t]+)?(?![a-z])[^\s;:]+:[^\s;]*[ \t]+([^\n;{]*)\{\{?((?:[^"\n;}]|"(?:[^"\\\n]|\\.)*")*)(\})?/u,
);
/** Units as a plain number and a currency. */
const UNITS = /^([-+]?)(?:\d[\d,]*(?:\.(\d*))?|\.(\d+))[ \t]+(\S+)$/u;
/**
 * A dated directive header (column-0, BOM-prefixed, or standalone indented),
 * allowing any source-date spelling and date-glued header tokens (w31-routine/578).
 */
const HEADER_DATE = new RegExp(
  String.raw`^\uFEFF?[ \t]*(${SOURCE_DATE})[ \t\r]*(?:${DATED_HEADER_TOKEN})`,
  "u",
);
/** A quoted label inside a cost spec, masked so a date inside it is ignored. */
const QUOTED_IN_COST = withStockLines(/"(?:[^"\\]|\\.)*"/gu);
/** A date in a cost spec, in any spelling Beancount's lexer reads (w31-routine/578). */
const COST_DATE = new RegExp(
  String.raw`(?:^|[\s,])(${SOURCE_DATE})(?=[\s,]|$)`,
  "u",
);

/** What a text's postings at cost say about its lots. */
interface LotLines {
  /** A line it cannot read, or a lot dated other than its day. */
  may: boolean;
  /** Each commodity's units scale, `-1` where two are written. */
  scales: Map<string, number>;
}

/** The start of the line before the one `start` starts, `-1` above the first. */
const lineAbove = (source: string, start: number): number =>
  start === 0 ? -1 : start === 1 ? 0 : source.lastIndexOf("\n", start - 2) + 1;

/** Canonical `YYYY-MM-DD` date of a directive header line, or `undefined`. */
function headerDateOf(line: string): string | undefined {
  const match = HEADER_DATE.exec(line);
  if (match !== null) return sourceDateOf(match[1]!);
  const stop = refusedLineStop(line);
  if (stop?.kind === "directive") {
    return sourceDateOf(line.slice(stop.at, stop.dateEnd));
  }
  return undefined;
}

/**
 * The day of the dated header above the posting line `line` starts, a
 * posting's transaction. The walk stops at the line `floor` starts, the last
 * posting read, whose day is `above`, so each line is read once for the whole
 * text.
 */
function dayOf(
  source: string,
  line: number,
  floor: number,
  above: string | undefined,
): string | undefined {
  let lineEnd = line;
  for (
    let start = lineAbove(source, line);
    start > floor;
    lineEnd = start, start = lineAbove(source, start)
  ) {
    const day = headerDateOf(source.slice(start, lineEnd - 1));
    if (day !== undefined) return day;
  }
  return above;
}

function readLotLines(source: string): LotLines {
  const scales = new Map<string, number>();
  let day: string | undefined;
  let floor = -1;
  for (let at = source.indexOf("{"); at !== -1;) {
    const start = source.lastIndexOf("\n", at) + 1;
    const end = source.indexOf("\n", at);
    at = end === -1 ? -1 : source.indexOf("{", end);
    const posting = AT_COST.exec(
      source.slice(start, end === -1 ? undefined : end),
    );
    if (posting === null) continue;
    if (posting[3] === undefined) return { may: true, scales };
    const read = UNITS.exec(posting[1]!.trim());
    if (read === null) return { may: true, scales };
    const [, sign, fraction, bare, currency = ""] = read;
    day = dayOf(source, start, floor, day);
    floor = start;
    const spec = posting[2]!;
    const rawDated = COST_DATE.exec(
      spec.includes('"') ? spec.replace(QUOTED_IN_COST, " ") : spec,
    )?.[1];
    const dated = rawDated === undefined ? undefined : sourceDateOf(rawDated);
    if (dated !== undefined && sign !== "-" && dated !== day) {
      return { may: true, scales };
    }
    const scale = (fraction ?? bare ?? "").length;
    const seen = scales.get(currency);
    if (seen === undefined) scales.set(currency, scale);
    else if (seen !== scale) scales.set(currency, -1);
  }
  return { may: false, scales };
}

/**
 * Each text's {@link LotLines}, read once for each text: BQL asks for every
 * query. Kept by size, not count, so a ledger of many files stays read.
 */
const read = new Map<string, LotLines>();
const READ_KEPT_CHARS = 32 * 1024 * 1024;
let readChars = 0;

function lotLinesOf(source: string): LotLines {
  const cached = read.get(source);
  if (cached !== undefined) return cached;
  const found = readLotLines(source);
  read.set(source, found);
  readChars += source.length;
  for (const kept of read.keys()) {
    if (readChars <= READ_KEPT_CHARS || kept === source) break;
    read.delete(kept);
    readChars -= kept.length;
  }
  return found;
}

/**
 * Whether the source may hold a sale stock books otherwise than the engine
 * (w31-routine/333), read off the text: units at cost written to two scales in one
 * commodity, as a lot of `2` sold `-3.0` is, or a lot bought or moved in
 * dated in its cost spec other than its day, which an account can take
 * after a later lot. Lots dated by their day are taken in date order, and
 * the engine lists lots dated alike in the order it took them, as stock does.
 * A line it cannot read says yes. It spares most ledgers the parse: BQL
 * reads the snapshot's stream only when {@link withStockBookedLots} changed a
 * posting there.
 */
export function sourceMayRebookLots(files: FileMap): boolean {
  const scales = new Map<string, number>();
  for (const source of Object.values(files)) {
    if (!source.includes("{")) continue;
    const lines = lotLinesOf(source);
    if (lines.may) return true;
    for (const [currency, scale] of lines.scales) {
      const seen = scales.get(currency);
      if (scale === -1 || (seen !== undefined && seen !== scale)) return true;
      scales.set(currency, scale);
    }
  }
  return false;
}
