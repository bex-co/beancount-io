import type BigNumber from "bignumber.js";
import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { transactionPostings } from "./block-index";
import { bucketCurrency } from "./cost-currency";
import { bookedNumber } from "./decimal-context";
import { isUnbookedDirective } from "./plugins/provenance";
import {
  postingAmounts,
  postingCurrencies,
  STOCK_CURRENCY,
} from "./posting-syntax-errors";
import { sourceDateOf } from "./source-date";
import { loadedFiles, splitIntoBlocks, type SourceBlock } from "./source-slice";
import { withStockLines } from "./stock-lines";

/**
 * A transaction that weighs in two or more currencies lists its postings one
 * currency group at a time, as stock books them (w31-routine/324).
 *
 * Beancount's `booking_full._book` books each currency group in turn and
 * replaces the entry's postings with the groups put together:
 *
 * - **Which group.** A posting's group is its cost currency, else its price
 *   currency, else its units currency (`get_bucket_currency`).
 * - **Group order.** By the first posting of each group in written order,
 *   counting the postings whose text names the group before those whose
 *   currency booking settles (`categorize_by_currency`'s `sortdict`).
 * - **Inside a group.** Written order (`replace_currencies`). A blank leg
 *   joins every group at its written place, and a reduction booked against
 *   several lots keeps its lots together, in the order they were matched.
 *
 * So `Assets:Usd 100.00 USD`, `Assets:Eur 50.00 EUR`, `Equity:Opening` books
 * as `Usd, Equity −100.00 USD, Eur, Equity −50.00 EUR` in stock `bean-query`,
 * `bea` and Fava. `@rustledger/wasm` 0.24.0 books the transaction whole: it
 * keeps the written order, puts the blank leg's first currency in its place
 * and the others at the end, and expands a reduction's lots in place. Every
 * reader of the booked postings showed that order: BQL's rows, `LIMIT` and
 * running `balance`, `JOURNAL`, `PRINT`, the journal and Entry Context.
 *
 * {@link withStockPostingOrder} puts the snapshot's postings in stock's
 * order, once, so every reader of the snapshot sees it, and BQL reads the
 * snapshot's stream whenever {@link sourceRegroupsPostings} finds a
 * transaction it may reorder. Entry IDs do not move: `hashEntry` hashes a
 * transaction's postings as a sorted set.
 *
 * Only a transaction found in the source is reordered, and only when each of
 * its booked postings is explained by a written one: a posting, the lots of a
 * reduction, or a currency of the blank leg. A transaction a plugin added
 * postings to (`currency_accounts`' neutralizing legs) keeps the engine's
 * order, as does one the engine could not book.
 */

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

/** A posting line as stock's booking reads it. */
interface WrittenPosting {
  account: string;
  /** The account alone: the blank leg, which joins every group. */
  auto: boolean;
  /** The group the text names, or `undefined` where booking settles it. */
  bucket: string | undefined;
  /** The units as written, either part may be left out. */
  units: BigNumber | undefined;
  unitsCurrency: string | undefined;
  cost: boolean;
  price: boolean;
}

/** A transaction whose postings stock may list in another order. */
interface Regrouped {
  date: string;
  postings: WrittenPosting[];
}

function readPosting(line: string): WrittenPosting | undefined {
  const currencies = postingCurrencies(line);
  const amounts = currencies && postingAmounts(line);
  if (currencies === undefined || amounts === undefined) return undefined;
  return {
    account: currencies.account,
    auto: currencies.auto,
    bucket: bucketCurrency(currencies),
    units: amounts.units,
    unitsCurrency: currencies.units,
    cost: amounts.cost,
    price: amounts.price !== undefined,
  };
}

/**
 * A posting line's amounts: what follows its flag and account, up to a
 * comment. A metadata line starts in lower case.
 */
const POSTING_AMOUNTS = withStockLines(
  /^[ \t]+(?:\S{1,2}[ \t]+)?(?![a-z])[^\s;:]+:[^\s;]*([^;\n]*)/gmu,
);
const STRING = withStockLines(/"(?:[^"\\]|\\.)*"/gu);
/** A currency as the posting reader reads one, a lone capital included. */
const CURRENCY = new RegExp(`${STOCK_CURRENCY}|[A-Z](?=[ \\t\\r]|$)`, "u");
const DIGIT = /\d/u;

/**
 * The group a posting line's amounts name, as stock reads them off the
 * text: the first currency in its cost spec, else after its price, else its
 * units'; `null` where it names none but has a number or a cost, which
 * booking settles, and `undefined` for the account alone.
 */
function namedGroup(amounts: string): string | null | undefined {
  const text = amounts.replace(STRING, "");
  const brace = text.indexOf("{");
  if (brace !== -1) {
    const close = text.indexOf("}", brace);
    const cost = CURRENCY.exec(
      text.slice(brace, close === -1 ? undefined : close + 1),
    );
    if (cost !== null) return cost[0];
  }
  const at = text.indexOf("@");
  if (at !== -1) return CURRENCY.exec(text.slice(at))?.[0] ?? null;
  if (brace !== -1) return null;
  const units = CURRENCY.exec(text);
  if (units !== null) return units[0];
  return DIGIT.test(text) ? null : undefined;
}

/**
 * A posting's group as {@link mayRegroup} reads it: the currency, `null`
 * where booking settles it, `undefined` for the blank leg.
 */
type Group = string | null | undefined;

/**
 * Whether stock may list the postings in another order than written. Each
 * group written in one run, with no blank leg and no posting whose group
 * booking settles, books in written order; so does one group, the blank leg
 * and one such posting included. Booking may put two such postings in two
 * groups.
 */
function mayRegroup(groups: readonly Group[]): boolean {
  let settled = 0;
  let blank = false;
  let apart = false;
  const done = new Set<string>();
  let current: string | undefined;
  for (const group of groups) {
    if (group === undefined) blank = true;
    else if (group === null) settled += 1;
    else if (group !== current) {
      if (done.has(group)) apart = true;
      if (current !== undefined) done.add(current);
      current = group;
    }
  }
  if (settled > 1) return true;
  if (done.size === 0) return false;
  return blank || settled > 0 || apart;
}

/**
 * Whether a block's posting lines, read cheaply ({@link namedGroup}), may be
 * listed in another order. It spares the posting reader the many
 * transactions in one group or in runs, like a payroll's; a line inside a
 * string can only make it say yes.
 */
function mayRegroupLines(block: SourceBlock): boolean {
  const body = block.text.indexOf("\n");
  if (body === -1) return false;
  const groups: Group[] = [];
  for (const [, amounts] of block.text.slice(body).matchAll(POSTING_AMOUNTS)) {
    groups.push(namedGroup(amounts!));
  }
  return mayRegroup(groups);
}

/**
 * Each text's transactions that stock may list in another order, read once
 * for each text: BQL asks for every query, and the parse once more. Kept by
 * size, not count, so a ledger of many files stays read.
 */
const scans = new Map<string, Regrouped[]>();
const SCANS_KEPT_CHARS = 32 * 1024 * 1024;
let scannedChars = 0;

function regroupedIn(source: string): Regrouped[] {
  const cached = scans.get(source);
  if (cached !== undefined) return cached;
  const found: Regrouped[] = [];
  for (const block of splitIntoBlocks(source)) {
    if (!block.isDated || !mayRegroupLines(block)) continue;
    const postings = transactionPostings(block, readPosting);
    const date = sourceDateOf(block.text);
    if (postings === null || date === undefined) continue;
    const written = postings.map(({ read }) => read);
    const groups = written.map((posting) =>
      posting.auto ? undefined : (posting.bucket ?? null),
    );
    if (mayRegroup(groups)) found.push({ date, postings: written });
  }
  scans.set(source, found);
  scannedChars += source.length;
  for (const kept of scans.keys()) {
    if (scannedChars <= SCANS_KEPT_CHARS || kept === source) break;
    scans.delete(kept);
    scannedChars -= kept.length;
  }
  return found;
}

/**
 * Whether a loaded file has a transaction whose postings stock may list in
 * another order than the engine (w31-routine/324). Read off the text, it spares most
 * ledgers the parse: BQL reads the snapshot's stream only when
 * {@link withStockPostingOrder} moved a posting there.
 */
export function sourceRegroupsPostings(
  files: FileMap,
  entryPoint: string,
): boolean {
  return regroupedFiles(files, entryPoint).length > 0;
}

/**
 * The loaded files with a transaction stock may list in another order. The
 * include walk only when one has.
 */
function regroupedFiles(files: FileMap, entryPoint: string): string[] {
  const found = Object.keys(files).filter(
    (file) => regroupedIn(files[file]!).length > 0,
  );
  if (found.length === 0) return found;
  return loadedFiles(files, entryPoint).filter((file) => found.includes(file));
}

/** Whether `posting` is `line` booked: the same account, units and kind. */
function books(line: WrittenPosting, posting: Posting): boolean {
  const { units } = posting;
  if (
    units == null ||
    posting.account !== line.account ||
    (line.unitsCurrency !== undefined &&
      units.currency !== line.unitsCurrency) ||
    line.cost !== (posting.cost != null) ||
    line.price !== (posting.price != null)
  ) {
    return false;
  }
  // Lots are summed by the caller.
  if (line.cost || line.units === undefined) return true;
  return bookedNumber(units.number)?.isEqualTo(line.units) === true;
}

/**
 * The written posting each booked posting comes from, or `null` when the
 * booked postings are not the written ones as the engine books them: each
 * posting in written order, a reduction as the consecutive lots its units sum
 * to, and the blank leg's currencies, the first in its place when
 * `firstInPlace`, the others after every written posting.
 */
function writtenIndexes(
  written: readonly WrittenPosting[],
  postings: readonly Posting[],
  firstInPlace: boolean,
): number[] | null {
  const autoAt = written.findIndex((line) => line.auto);
  const auto = written[autoAt];
  const fills = (posting: Posting | undefined) =>
    auto !== undefined &&
    posting?.units != null &&
    posting.account === auto.account &&
    posting.cost == null &&
    posting.price == null;
  const found: number[] = [];
  let at = 0;
  for (const [index, line] of written.entries()) {
    if (line.auto) {
      if (!firstInPlace) continue;
      if (!fills(postings[at])) return null;
      found.push(index);
      at += 1;
      continue;
    }
    const first = postings[at];
    if (first === undefined || !books(line, first)) return null;
    found.push(index);
    at += 1;
    if (!line.cost || line.units === undefined) continue;
    let sum = bookedNumber(first.units!.number);
    while (sum !== undefined && !sum.isEqualTo(line.units)) {
      const lot = postings[at];
      if (lot === undefined || !books(line, lot)) return null;
      if (lot.units!.currency !== first.units!.currency) return null;
      const units = bookedNumber(lot.units!.number);
      sum = units === undefined ? undefined : sum.plus(units);
      found.push(index);
      at += 1;
    }
    if (sum === undefined) return null;
  }
  for (; at < postings.length; at += 1) {
    if (!fills(postings[at])) return null;
    found.push(autoAt);
  }
  return found;
}

/** A booked posting's group: its cost currency, else its price's, else its units'. */
const groupOf = (posting: Posting): string =>
  posting.cost?.currency ?? posting.price?.currency ?? posting.units!.currency;

/**
 * `postings` in stock's order, given the written posting each comes from, or
 * `null` when the groups they were booked in are not the ones stock books
 * them in: a posting in two groups, or in another than its text names.
 */
function stockOrder(
  written: readonly WrittenPosting[],
  postings: readonly Posting[],
  indexes: readonly number[],
): Posting[] | null {
  const lineGroups = new Map<number, string>();
  postings.forEach((posting, at) => {
    const index = indexes[at]!;
    if (written[index]!.auto) return;
    const group = groupOf(posting);
    if ((lineGroups.get(index) ?? group) !== group) lineGroups.set(index, "");
    else lineGroups.set(index, group);
  });
  // A group's place: its first posting that names it, else its first one.
  const named = new Map<string, number>();
  const settled = new Map<string, number>();
  for (const [index, group] of [...lineGroups].sort(([a], [b]) => a - b)) {
    const { bucket } = written[index]!;
    if (group === "" || (bucket !== undefined && bucket !== group)) {
      return null;
    }
    const first = bucket === undefined ? settled : named;
    if (!first.has(group)) first.set(group, index);
  }
  const placed = postings.map((posting, at) => {
    const index = indexes[at]!;
    const group = written[index]!.auto
      ? posting.units!.currency
      : lineGroups.get(index)!;
    return {
      posting,
      at,
      index,
      place: named.get(group) ?? settled.get(group),
    };
  });
  // The blank leg joins the groups the written postings make.
  if (placed.some(({ place }) => place === undefined)) return null;
  return placed
    .sort((a, b) => a.place! - b.place! || a.index - b.index || a.at - b.at)
    .map(({ posting }) => posting);
}

/** `directive`'s postings in stock's order, if `written` is its text. */
function reordered(
  written: readonly WrittenPosting[],
  directive: Transaction,
): Posting[] | null {
  const indexes =
    writtenIndexes(written, directive.postings, true) ??
    writtenIndexes(written, directive.postings, false);
  return indexes === null
    ? null
    : stockOrder(written, directive.postings, indexes);
}

/**
 * Puts the postings of each transaction that weighs in two or more currencies
 * in stock's order, in place (w31-routine/324), and says whether one moved. Each
 * candidate the source holds is claimed by the first unclaimed transaction
 * that day that it explains; twins are reordered alike. A transaction the
 * engine could not book keeps its order.
 */
export function withStockPostingOrder(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): boolean {
  const byDate = new Map<string, Regrouped[]>();
  for (const file of regroupedFiles(files, entryPoint)) {
    for (const candidate of regroupedIn(files[file]!)) {
      const day = byDate.get(candidate.date);
      if (day === undefined) byDate.set(candidate.date, [candidate]);
      else day.push(candidate);
    }
  }
  if (byDate.size === 0) return false;
  const claimed = new Set<Regrouped>();
  let moved = false;
  for (const directive of directives) {
    if (directive.type !== "transaction" || isUnbookedDirective(directive)) {
      continue;
    }
    for (const candidate of byDate.get(directive.date) ?? []) {
      if (claimed.has(candidate)) continue;
      const postings = reordered(candidate.postings, directive);
      if (postings === null) continue;
      claimed.add(candidate);
      if (postings.some((posting, at) => posting !== directive.postings[at])) {
        directive.postings = postings;
        moved = true;
      }
      break;
    }
  }
  return moved;
}
