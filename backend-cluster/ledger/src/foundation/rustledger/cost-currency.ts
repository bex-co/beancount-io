import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { averageBookingErrors, mayBookAverage } from "./average-booking";
import { bookedNumber } from "./decimal-context";
import {
  headerNarration,
  indexBlocks,
  transactionPostings,
} from "./block-index";
import { pairBookErrors, unbookedTransactions } from "./book-errors";
import { restoreEntrySortOrder } from "./entry-sort-order";
import {
  postingCurrencies,
  type PostingCurrencies,
} from "./posting-syntax-errors";
import { sourceDateOf } from "./source-date";
import { loadedFiles, splitIntoBlocks, type SourceBlock } from "./source-slice";
import { withStockLines } from "./stock-lines";

/**
 * A sale written without its lot's currency (`-0.2 QABTCX {} @ 40000 USD`)
 * books against lots in one cost currency only, the one Beancount gives it.
 * Its `categorize_by_currency` (`booking_full.py`) takes the cost currency
 * a cost spec leaves out from the posting's price, else from the
 * transaction's one other currency when this is its only posting of unknown
 * currency, else from the account's holdings when they are all in one cost
 * currency, and refuses the transaction `Failed to categorize posting N`
 * when none of the three settles it.
 *
 * rustledger 0.24 matches a reduction's lots on the cost spec's own fields, so
 * an empty currency matched every lot: with one lot bought in EUR and one in
 * USD, a FIFO sale for USD took the EUR lot and booked a gain in two
 * currencies, a sale larger than the USD lots took both, and STRICT found two
 * lots where stock finds one (w31-routine/198). {@link withCostCurrencies} writes the
 * currency of the first two rules into the braces before the engine books;
 * the third is the engine's own answer, since every lot it can match is then
 * in that currency. {@link costCurrencyRefusals} reports the transactions
 * none of them settles, which stock leaves out of its entries.
 *
 * A posting that leaves its units currency out at a cost or a price
 * (`Assets:Euro  @ 1.10 USD`, `Assets:Broker  {110.00 USD}`) takes it from the
 * account's holdings in the same step, when they are in exactly one currency,
 * and stock refuses the transaction `Could not resolve units currency`
 * otherwise (`booking_full.py:435-447`, w31-routine/245). The engine gives such a
 * posting its price's currency, or refuses the cost. The walk over the booked
 * stream that settles a cost currency from the account's lots settles these
 * too: {@link withHeldCostCurrencies} writes the currency in front of the cost
 * or price, and {@link costCurrencyRefusals} refuses the rest.
 *
 * A price written without its currency on a posting held at cost
 * (`-3 QAR {100.00 USD} @ 120.00`) takes the cost's currency in the same step
 * (`booking_full.py:361-362`), or the one the transaction or the account's
 * lots give a cost that leaves it out too. The engine drops such a price,
 * so the sale read no price in BQL or the journal and no proceeds in the
 * capital gains (w31-routine/300). The currency is written after the price's number
 * where the cost's is settled: by the text in {@link withCostCurrencies}, by
 * the account's lots in {@link withHeldCostCurrencies}.
 */

/** Stock's `MISSING`: a currency the text leaves out, apart from none at all. */
const MISSING = Symbol("MISSING");
type Slot = string | typeof MISSING | null;

/** A one-line cost spec's inside, `{{…}}`'s too. */
const BRACED = /\{([^{}\n]*)\}/gu;
const STRING = withStockLines(/"(?:[^"\\]|\\.)*"/gu);
/** The date and narration that end an engine `BOOK` error with no place. */
const BOOK_ENTRY = withStockLines(
  /\((\d{4}-\d{2}-\d{2}), "((?:[^"\\]|\\.)*)"\)$/u,
);
const ESCAPE = withStockLines(/\\(.)/gu);

const unescape = (text: string): string => text.replace(ESCAPE, "$1");

/**
 * A posting line that may leave its units currency out at a cost or a price:
 * an account, then nothing but a number expression before the `{` or `@`. Read
 * only to skip a text that holds none. No two runs can share a space, so a
 * long line fails in one pass.
 */
const MAY_LEAVE_UNITS_OUT = withStockLines(
  /^[ \t]+(?:[*!&#?%][ \t]*|[A-Z][ \t]+)?[^\s;:]+:[^\s;]*[ \t]+(?:[-+*/().,\d][-+*/().,\d \t]*)?[@{]/mu,
);

/**
 * A price after a cost spec with nothing but a number expression up to the
 * line's end or a comment: one that may leave its currency out. Read only to
 * skip a text that holds none; the class after the first character holds the
 * spaces, so a long line fails in one pass.
 */
const MAY_LEAVE_PRICE_OUT = withStockLines(
  /\}[ \t]*@@?[ \t]*[-+*/().,\d][-+*/().,\d \t]*(?:;|\r?$)/mu,
);

/**
 * Whether `text` may hold a cost spec with no currency in it, labels aside,
 * a posting with no units currency at a cost or a price, or a price with no
 * currency at a cost.
 */
function mayLeaveCurrencyOut(text: string): boolean {
  if (!text.includes("{") && !text.includes("@")) return false;
  if (MAY_LEAVE_UNITS_OUT.test(text)) return true;
  if (MAY_LEAVE_PRICE_OUT.test(text)) return true;
  for (const match of text.matchAll(BRACED)) {
    if (!/[A-Z]/u.test(match[1]!.replace(STRING, ""))) return true;
  }
  return false;
}

/**
 * A posting's cost and price currencies as `categorize_by_currency` first
 * fills them in: a cost currency left out takes the price's, and a price
 * currency left out the cost's. `null` where the line has no cost or price.
 */
function filledIn(posting: PostingCurrencies): { cost: Slot; price: Slot } {
  let cost: Slot = posting.cost ? (posting.cost.currency ?? MISSING) : null;
  let price: Slot = posting.price ? (posting.price.currency ?? MISSING) : null;
  if (cost === MISSING && typeof price === "string") cost = price;
  if (price === MISSING && typeof cost === "string") price = cost;
  return { cost, price };
}

/**
 * The currency group stock books a posting in, read off its own text: its
 * cost currency, else its price currency, else its units' currency when it
 * has neither (`get_bucket_currency`, `booking_full.py:265-283`). `undefined`
 * where the text leaves it to the transaction's other postings or the
 * account's lots, and for an auto posting, which joins every group.
 */
export function bucketCurrency(posting: PostingCurrencies): string | undefined {
  if (posting.auto) return undefined;
  const { cost, price } = filledIn(posting);
  if (typeof cost === "string") return cost;
  if (typeof price === "string") return price;
  return cost === null && price === null ? posting.units : undefined;
}

/**
 * The cost currency stock's first two rules give each posting of one
 * transaction whose cost spec leaves it out, by the posting's index, or
 * `MISSING` where neither rule settles it: the posting's price currency, then
 * the transaction's one other currency when this is its only posting of
 * unknown currency (`categorize_by_currency`, `booking_full.py:296-399`).
 */
function textCostCurrencies(
  postings: readonly PostingCurrencies[],
): Map<number, string | typeof MISSING> {
  const found = new Map<number, string | typeof MISSING>();
  const groups = new Set<string>();
  const unknown: Array<{ index: number; cost: Slot }> = [];
  postings.forEach((posting, index) => {
    if (posting.auto) return;
    const { cost } = filledIn(posting);
    const bucket = bucketCurrency(posting);
    if (bucket === undefined) unknown.push({ index, cost });
    else groups.add(bucket);
    if (posting.cost !== undefined && posting.cost.currency === undefined) {
      found.set(index, cost as string | typeof MISSING);
    }
  });
  const [only] = unknown;
  if (unknown.length === 1 && groups.size === 1 && only!.cost === MISSING) {
    found.set(only!.index, [...groups][0]!);
  }
  return found;
}

/** A transaction block's date and narration, the engine's `(date, "narration")`. */
const entryKey = (date: string, narration: string): string =>
  `${date}\u0000${narration}`;

/** A transaction as its text can be found in the booked stream. */
interface Written {
  file: string;
  /** Its first line, 1-based. */
  line: number;
  date: string;
  /** Its date and narration ({@link entryKey}). */
  key: string;
  /** Every posting's account. */
  accounts: Set<string>;
  /** The accounts of the postings that do not take the residual. */
  written: Set<string>;
  /** How many postings it writes. */
  count: number;
}

/** Where a cost spec's currency goes on its line ({@link PostingCurrencies}). */
type Insert = NonNullable<NonNullable<PostingCurrencies["cost"]>["insert"]>;

/** Where a units currency goes on its line ({@link PostingCurrencies}). */
type UnitsInsert = NonNullable<PostingCurrencies["unitsInsert"]>;

/** Where a price's currency goes on its line ({@link PostingCurrencies}). */
type PriceInsert = NonNullable<
  NonNullable<PostingCurrencies["price"]>["insert"]
>;

/**
 * Where the currency goes in a price with no currency on a posting with a
 * cost spec, which takes the cost's currency; `undefined` for any other.
 */
const priceInsert = (posting: PostingCurrencies): PriceInsert | undefined =>
  posting.cost === undefined ? undefined : posting.price?.insert;

/**
 * A transaction whose text leaves a cost currency no rule of its own settles,
 * or a units currency at a cost or a price, which only the account's
 * holdings settle.
 */
interface Unsettled extends Written {
  /**
   * Those cost postings: index in the transaction, line, account, and where
   * the currency goes, but for a merge cost, and in a price that leaves it
   * out too.
   */
  postings: Array<{
    index: number;
    line: number;
    account: string;
    insert?: Insert;
    price?: PriceInsert;
  }>;
  /** Those units postings, and where the currency goes. */
  units: Array<{
    index: number;
    line: number;
    account: string;
    insert: UnitsInsert;
  }>;
}

/** `line` with `currency` written into its cost spec at `insert`. */
const withCurrency = (
  line: string,
  insert: Insert | UnitsInsert | PriceInsert,
  currency: string,
) =>
  line.slice(0, insert.at) +
  insert.before +
  currency +
  ("after" in insert ? insert.after : "") +
  line.slice(insert.at);

/** `block` as {@link Written} reads it, or `undefined` when it cannot. */
function written(
  file: string,
  block: SourceBlock,
  postings: ReadonlyArray<{ read: PostingCurrencies }>,
): Written | undefined {
  const narration = headerNarration(block);
  const date = sourceDateOf(block.text);
  if (narration === undefined || date === undefined) return undefined;
  return {
    file,
    line: block.startLine + 1,
    date,
    key: entryKey(date, narration),
    accounts: new Set(postings.map(({ read }) => read.account)),
    written: new Set(
      postings.flatMap(({ read }) => (read.auto ? [] : [read.account])),
    ),
    count: postings.length,
  };
}

/** What one text says of its cost currencies, read once for each text. */
interface Scan {
  /** The text with each currency its transactions give written in. */
  rewritten: string;
  /** Its transactions that leave one unsettled, `file` left blank. */
  unsettled: Unsettled[];
}

/**
 * The last texts read. `parseableFiles` hands a ledger's files over several
 * times for one parse and for every query; on a 1.5 MB ledger with 5,000
 * `{} @ … USD` sales, each read takes about 35 ms.
 */
const scans = new Map<string, Scan>();
const SCANS_KEPT = 8;

function scan(source: string): Scan {
  const cached = scans.get(source);
  if (cached !== undefined) return cached;
  if (!mayLeaveCurrencyOut(source)) {
    return { rewritten: source, unsettled: [] };
  }
  const unsettled: Unsettled[] = [];
  let lines: string[] | undefined;
  for (const block of splitIntoBlocks(source)) {
    if (!block.isDated || !mayLeaveCurrencyOut(block.text)) continue;
    const postings = transactionPostings(block, postingCurrencies);
    if (postings === null) continue;
    const left: Unsettled["postings"] = [];
    const currencies = textCostCurrencies(postings.map(({ read }) => read));
    postings.forEach(({ line, read }, index) => {
      const currency = currencies.get(index);
      const insert = read.cost?.insert;
      const price = priceInsert(read);
      if (currency === MISSING) {
        left.push({ index, line, account: read.account, insert, price });
        return;
      }
      // The cost's currency: as written, or as the text gives it.
      const cost = read.cost?.currency ?? currency;
      const inserts = [
        ...(currency !== undefined && insert !== undefined ? [insert] : []),
        ...(cost !== undefined && price !== undefined ? [price] : []),
      ];
      if (inserts.length === 0) return;
      lines ??= source.split("\n");
      // The price's first, so the cost's place stays where it was read.
      for (const at of inserts.reverse()) {
        lines[line - 1] = withCurrency(lines[line - 1]!, at, cost!);
      }
    });
    const units = postings.flatMap(({ line, read }, index) =>
      read.unitsInsert === undefined
        ? []
        : [{ index, line, account: read.account, insert: read.unitsInsert }],
    );
    const transaction =
      (left.length > 0 || units.length > 0) && written("", block, postings);
    if (transaction) unsettled.push({ ...transaction, postings: left, units });
  }
  const found = {
    rewritten: lines === undefined ? source : lines.join("\n"),
    unsettled,
  };
  if (scans.size >= SCANS_KEPT) scans.delete(scans.keys().next().value!);
  scans.set(source, found);
  return found;
}

/**
 * `source` with each cost currency Beancount reads from the transaction's own
 * text written into the cost spec that leaves it out: `{}` → `{USD}`,
 * `{10}` → `{10 USD}`, `{2026-02-01}` → `{USD, 2026-02-01}`, `{{500}}` →
 * `{{500 USD}}`. The currency comes from the posting's price (`@ 40000 USD`),
 * or from the transaction's one other currency when this posting is its only
 * one of unknown currency, as stock's `categorize_by_currency` takes it. No
 * line moves. A transaction with a line that does not read as a posting, a
 * merge cost (`{*}`) and a cost neither rule settles stay as written.
 */
export function withCostCurrencies(source: string): string {
  return scan(source).rewritten;
}

/**
 * Each loaded transaction that leaves a cost currency unsettled, with every
 * other one written on its day under its date and narration, keyed by those;
 * a transaction with no unsettled posting is a {@link Written} only.
 */
function unsettledTransactions(
  files: FileMap,
  entryPoint: string,
): Map<string, Array<Unsettled | Written>> {
  const order = loadedFiles(files, entryPoint);
  const byKey = new Map<string, Array<Unsettled | Written>>();
  const days = new Set<string>();
  for (const file of order) {
    for (const transaction of scan(files[file] ?? "").unsettled) {
      byKey.set(transaction.key, []);
      days.add(transaction.date);
    }
  }
  if (byKey.size === 0) return byKey;
  const index = indexBlocks(files);
  for (const file of order) {
    for (const block of index.blocks(file)) {
      const date = sourceDateOf(block.text);
      if (date === undefined || !days.has(date)) continue;
      const postings = transactionPostings(block, postingCurrencies);
      const found = postings && written(file, block, postings);
      if (!found || !byKey.has(found.key)) continue;
      const left = scan(files[file]!).unsettled.find(
        ({ line }) => line === found.line,
      );
      byKey
        .get(found.key)!
        .push(left === undefined ? found : { ...left, file });
    }
  }
  return byKey;
}

const unsettledCache = new WeakMap<
  FileMap,
  { entryPoint: string; found: ReturnType<typeof unsettledTransactions> }
>();

function cachedUnsettled(files: FileMap, entryPoint: string) {
  const cached = unsettledCache.get(files);
  if (cached?.entryPoint === entryPoint) return cached.found;
  const found = unsettledTransactions(files, entryPoint);
  unsettledCache.set(files, { entryPoint, found });
  return found;
}

/**
 * Whether any loaded transaction leaves a cost currency that its own text
 * does not settle, or a units currency at a cost or a price, which
 * {@link costCurrencyRefusals} needs the booked stream to judge. Most ledgers
 * write every currency, and skip reading it.
 */
export function mayLeaveCostCurrencyUnsettled(
  files: FileMap,
  entryPoint: string,
): boolean {
  return cachedUnsettled(files, entryPoint).size > 0;
}

/** Whether `transaction`'s text may be the source of `directive`. */
function writes(transaction: Written, directive: DirectiveJson): boolean {
  if (directive.type !== "transaction") return false;
  const accounts = new Set(directive.postings.map(({ account }) => account));
  return (
    [...accounts].every((account) => transaction.accounts.has(account)) &&
    [...transaction.written].every((account) => accounts.has(account))
  );
}

type BookedPosting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

/** A booked cost's per-unit figure, as text that compares. */
function perUnit(cost: NonNullable<BookedPosting["cost"]>): string {
  const number = cost.number;
  if (number?.kind === "per_unit") return new BigNumber(number.value).toFixed();
  if (number?.kind === "per_unit_from_total") {
    return new BigNumber(number.per_unit).toFixed();
  }
  return JSON.stringify(number ?? null);
}

/** Each transaction of `directives` that a loaded {@link Unsettled} writes. */
function pairedTransactions(
  directives: readonly DirectiveJson[],
  byKey: ReturnType<typeof unsettledTransactions>,
): {
  paired: Map<DirectiveJson, Unsettled>;
  candidates: Map<string, DirectiveJson[]>;
} {
  const candidates = new Map<string, DirectiveJson[]>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const key = entryKey(directive.date, directive.narration ?? "");
    if (!byKey.has(key)) continue;
    const list = candidates.get(key) ?? [];
    list.push(directive);
    candidates.set(key, list);
  }
  const paired = new Map<DirectiveJson, Unsettled>();
  for (const [key, transactions] of byKey) {
    const stream = candidates.get(key) ?? [];
    for (const transaction of transactions) {
      if (!("postings" in transaction)) continue;
      const matches = stream.filter((directive) =>
        writes(transaction, directive),
      );
      if (matches.length !== 1) continue;
      const rivals = transactions.filter((other) => writes(other, matches[0]!));
      if (rivals.length === 1) paired.set(matches[0]!, transaction);
    }
  }
  return { paired, candidates };
}

/**
 * A transaction stock's last rule refuses, and the postings it fails on: the
 * costs it cannot categorize, and the units currencies it cannot resolve.
 */
interface HoldingsRefused {
  directive: DirectiveJson;
  transaction: Unsettled;
  failed: Unsettled["postings"];
  unresolved: Unsettled["units"];
}

/**
 * A transaction stock's last rule settles, with each cost posting's currency
 * and each units posting's.
 */
interface HoldingsSettled {
  directive: DirectiveJson;
  transaction: Unsettled;
  currencies: string[];
  units: string[];
}

/**
 * Stock's last rule for each cost currency a transaction's text leaves
 * unsettled, over `directives`, the booked stream in stock's order: the
 * account's lots before the transaction. A transaction with such a posting
 * whose account holds lots in no cost currency or in more than one is
 * `refused`, and adds nothing to the lots. So is one with a posting that
 * leaves its units currency out and whose account holds no currency or more
 * than one, at cost or not, unless that posting's cost failed already: stock
 * puts such a posting in no group. One whose postings it all settles is
 * `settled` with the currency of each, and adds its positions in those
 * currencies, whichever the engine took.
 */
function walkHoldings(
  directives: readonly DirectiveJson[],
  paired: ReadonlyMap<DirectiveJson, Unsettled>,
  unbooked: ReadonlySet<DirectiveJson>,
): { refused: HoldingsRefused[]; settled: HoldingsSettled[] } {
  const found = {
    refused: [] as HoldingsRefused[],
    settled: [] as HoldingsSettled[],
  };
  const held = lotsHeld();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const transaction = paired.get(directive);
    if (transaction === undefined) {
      if (!unbooked.has(directive)) held.book(directive);
      continue;
    }
    const currencies = transaction.postings.map(({ account }) => [
      ...held.costCurrencies(account),
    ]);
    const failed = transaction.postings.filter(
      (_, at) => currencies[at]!.length !== 1,
    );
    const uncategorized = new Set(failed.map(({ index }) => index));
    const unitsCurrencies = transaction.units.map(({ account }) => [
      ...held.currencies(account),
    ]);
    const unresolved = transaction.units.filter(
      ({ index }, at) =>
        unitsCurrencies[at]!.length !== 1 && !uncategorized.has(index),
    );
    if (failed.length > 0 || unresolved.length > 0) {
      found.refused.push({ directive, transaction, failed, unresolved });
      continue;
    }
    const settled = currencies.map(([currency]) => currency!);
    const units = unitsCurrencies.map(([currency]) => currency!);
    found.settled.push({
      directive,
      transaction,
      currencies: settled,
      units,
    });
    if (unbooked.has(directive)) continue;
    // In the currencies stock gives it, so a later transaction's last rule
    // reads the positions stock holds. Units the engine took in another
    // currency keep its number: until they are written in and booked again,
    // only whether a position is held counts.
    const booked = bookedAsWritten(directive, transaction);
    if (booked === undefined) {
      held.book(directive);
      continue;
    }
    const costOf = new Map(
      transaction.postings.map(({ index }, at) => [index, settled[at]!]),
    );
    const unitsOf = new Map(
      transaction.units.map(({ index }, at) => [index, units[at]!]),
    );
    held.book({
      ...directive,
      postings: booked.map((posting, index) => {
        const cost = costOf.get(index);
        const currency = unitsOf.get(index);
        return {
          ...posting,
          ...(cost === undefined || posting.cost == null
            ? {}
            : { cost: { ...posting.cost, currency: cost } }),
          ...(currency === undefined || posting.units === undefined
            ? {}
            : { units: { ...posting.units, currency } }),
        };
      }),
    });
  }
  return found;
}

/**
 * `directive`'s postings when they are `transaction`'s, one for each it
 * writes and in its order; `undefined` when the engine split one across lots.
 */
function bookedAsWritten(
  directive: Extract<DirectiveJson, { type: "transaction" }>,
  transaction: Unsettled,
): BookedPosting[] | undefined {
  const { postings } = directive;
  if (postings.length !== transaction.count) return undefined;
  return [...transaction.postings, ...transaction.units].every(
    ({ index, account }) => postings[index]?.account === account,
  )
    ? postings
    : undefined;
}

/**
 * The transactions Beancount refuses `Failed to categorize posting N`, each
 * error on the posting's own line as stock places it: a cost spec with no
 * currency that neither its price nor the transaction's other currency
 * settles (those {@link withCostCurrencies} wrote in), in an account whose
 * holdings before the transaction are in no cost currency or in more than one.
 * Then those it refuses `Could not resolve units currency`: a posting with no
 * units currency at a cost or a price, in an account whose holdings before the
 * transaction are in no currency or in more than one (w31-routine/245).
 * Stock leaves the transaction out of its entries before it books it, so the
 * engine's own errors on it (`replaced`: those on its first line, and a `BOOK`
 * error that names its date and narration alone) give way, and the
 * transactions come back to be marked not booked.
 *
 * `directives` is the booked stream in stock's order; `unbooked` the
 * transactions it already leaves out, which hold nothing. A transaction is
 * found by its date, narration and accounts; one its text cannot be told from
 * another by is left as the engine booked it. `unresolved` holds the units
 * errors among `errors`, which stock reports after a second auto posting's.
 */
export function costCurrencyRefusals(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
  unbooked: ReadonlySet<DirectiveJson>,
): {
  errors: BeancountError[];
  unresolved: Set<BeancountError>;
  refused: DirectiveJson[];
  replaced: Set<BeancountError>;
} {
  const found = {
    errors: [] as BeancountError[],
    unresolved: new Set<BeancountError>(),
    refused: [] as DirectiveJson[],
    replaced: new Set<BeancountError>(),
  };
  const byKey = cachedUnsettled(files, entryPoint);
  if (byKey.size === 0) return found;
  const { paired, candidates } = pairedTransactions(directives, byKey);
  if (paired.size === 0) return found;
  let pairedErrors: ReturnType<typeof pairBookErrors> | undefined;

  for (const { directive, transaction, failed, unresolved } of walkHoldings(
    directives,
    paired,
    unbooked,
  ).refused) {
    if (directive.type !== "transaction") continue;
    found.refused.push(directive);
    const refusal = (line: number, message: string): BeancountError => ({
      message,
      code: "BOOK",
      phase: "validate",
      hint: null,
      file: transaction.file,
      line,
      column: 1,
      end_line: null,
      end_column: null,
      severity: "error",
    });
    for (const posting of failed) {
      found.errors.push(
        refusal(
          posting.line,
          `Failed to categorize posting ${posting.index + 1}`,
        ),
      );
    }
    for (const posting of unresolved) {
      const error = refusal(posting.line, "Could not resolve units currency");
      found.errors.push(error);
      found.unresolved.add(error);
    }
    const named = candidates.get(
      entryKey(directive.date, directive.narration ?? ""),
    );
    for (const error of errors) {
      if (error.severity !== "error" || error.phase === "parse") continue;
      const entry = error.file ? null : BOOK_ENTRY.exec(error.message.trim());
      const naming =
        error.code === "BOOK" &&
        entry !== null &&
        entryKey(entry[1]!, unescape(entry[2]!)) ===
          entryKey(directive.date, directive.narration ?? "");
      // Of twins, the one the engine left unbooked as the error says
      // (w31-routine/315).
      const twin = () => {
        pairedErrors ??= pairBookErrors(
          errors.filter((each) => !each.file),
          directives,
        );
        const pair = pairedErrors.get(error);
        return pair?.twins[pair.nth];
      };
      const onIt =
        (error.file === transaction.file && error.line === transaction.line) ||
        (naming && (named?.length === 1 || twin() === directive));
      if (onIt) found.replaced.add(error);
    }
  }
  return found;
}

/**
 * `files` with the cost currency of each transaction that stock's last rule
 * settles written into its cost specs, when the engine booked one of them in
 * another currency; `undefined` when it booked them all as stock does.
 *
 * Stock gives a cost spec its account's one cost currency when neither its
 * price nor the transaction's one other currency settles it: of two buys
 * `{20}` and `{22}` against `-42 USD` into an account holding a `{10 EUR}`
 * lot, both are EUR lots and the transaction does not balance. The engine
 * takes the other leg's currency for a buy and books two USD lots, and fails
 * a buy whose only other posting is an auto one (w31-routine/202). A sale matches
 * only lots in that currency either way. Every such posting of the
 * transaction is written, so none is left for the rule of one unknown
 * posting, and no line moves.
 *
 * A price that leaves its currency out beside such a cost takes the same
 * currency, written after its number, and the transaction's costs are written
 * with it, as the engine drops the price whichever lots it took (w31-routine/300).
 *
 * A units currency stock takes from the account's holdings is written in
 * front of the cost or price (`Assets:Euro  EUR  @ 1.10 USD`), when the engine
 * booked the posting's units in another currency or none (w31-routine/245). One stock
 * refuses stays as written, to be read again once those before it are booked
 * as stock books them; {@link costCurrencyRefusals} refuses what is left.
 *
 * `booked` is the engine's booking of `files`: the transactions it failed and
 * the AVERAGE sales the ledger refuses add no lots.
 */
export function withHeldCostCurrencies(
  booked: {
    directives: readonly DirectiveJson[];
    errors: readonly BeancountError[];
  },
  files: FileMap,
  entryPoint: string,
): FileMap | undefined {
  const byKey = cachedUnsettled(files, entryPoint);
  if (byKey.size === 0) return undefined;
  const directives = restoreEntrySortOrder(
    [...booked.directives],
    files,
    entryPoint,
  );
  const { paired } = pairedTransactions(directives, byKey);
  if (paired.size === 0) return undefined;
  const unbooked = new Set([
    ...unbookedTransactions(booked.errors, directives),
    ...(mayBookAverage(files)
      ? averageBookingErrors(directives, files, entryPoint).refused
      : []),
  ]);
  const lines = new Map<string, string[]>();
  for (const { directive, transaction, currencies, units } of walkHoldings(
    directives,
    paired,
    unbooked,
  ).settled) {
    if (directive.type !== "transaction") continue;
    // Taken in another currency, or in none where the engine failed it. A
    // posting split across lots is written in, as it cannot be told, and so
    // is a price with no currency, which the engine drops.
    const postings = bookedAsWritten(directive, transaction);
    const other =
      postings === undefined ||
      transaction.postings.some(({ price }) => price !== undefined) ||
      transaction.postings.some(({ index }, at) => {
        const cost = postings[index]!.cost;
        return cost != null && cost.currency !== currencies[at];
      });
    const otherUnits =
      postings === undefined ||
      transaction.units.some(
        ({ index }, at) => postings[index]!.units?.currency !== units[at],
      );
    // A merge cost (`{*}`) has nowhere to write it.
    const inserts = [
      ...(other
        ? transaction.postings.flatMap(({ line, insert, price }, at) =>
            [insert, price].flatMap((place) =>
              place === undefined
                ? []
                : [{ line, insert: place, currency: currencies[at]! }],
            ),
          )
        : []),
      ...(otherUnits
        ? transaction.units.map(({ line, insert }, at) => ({
            line,
            insert,
            currency: units[at]!,
          }))
        : []),
    ];
    if (inserts.length === 0) continue;
    let text = lines.get(transaction.file);
    if (text === undefined) {
      text = files[transaction.file]!.split("\n");
      lines.set(transaction.file, text);
    }
    // From the end of each line, so no insert moves another.
    inserts.sort((a, b) => a.line - b.line || b.insert.at - a.insert.at);
    for (const { line, insert, currency } of inserts) {
      text[line - 1] = withCurrency(text[line - 1]!, insert, currency);
    }
  }
  if (lines.size === 0) return undefined;
  const result: FileMap = { ...files };
  for (const [file, text] of lines) result[file] = text.join("\n");
  return result;
}

/**
 * Each account's positions as a stream books them, one transaction after
 * another, for stock's last rules for a currency a posting leaves out: the
 * account's holdings, when they are all in one cost currency, or, for a units
 * currency, all in one currency.
 */
export function lotsHeld() {
  // Units by position, per account: a lot at cost, or units held without one.
  const held = new Map<
    string,
    Map<string, { currency: string; cost?: string; units: BigNumber }>
  >();
  const positions = (account: string) => [
    ...(held.get(account)?.values() ?? []),
  ];
  return {
    /** The cost currencies of `account`'s lots so far. */
    costCurrencies: (account: string): Set<string> =>
      new Set(positions(account).flatMap(({ cost }) => cost ?? [])),
    /** The currencies of `account`'s positions so far, at cost or not. */
    currencies: (account: string): Set<string> =>
      new Set(positions(account).map(({ currency }) => currency)),
    /**
     * Whether `number` units of `currency` reduce `account`'s positions so
     * far, as stock's `Inventory.is_reduced_by` reads them: a position in
     * that currency, at cost or not, has the other sign.
     */
    reducedBy: (account: string, currency: string, number: BigNumber) =>
      !number.isZero() &&
      positions(account).some(
        (position) =>
          position.currency === currency &&
          position.units.isNegative() !== number.isNegative(),
      ),
    /** Add a booked transaction's postings to the positions. */
    book: (directive: DirectiveJson): void => {
      if (directive.type !== "transaction") return;
      for (const posting of directive.postings) {
        const cost = posting.cost;
        const currency = posting.units?.currency;
        const number =
          posting.units === undefined
            ? undefined
            : bookedNumber(posting.units.number);
        // A position the engine could not fill, in no currency or none at
        // cost, is no holding stock's rules read.
        if (!currency || number === undefined) continue;
        if (cost != null && !cost.currency) continue;
        const lots = held.get(posting.account) ?? new Map();
        held.set(posting.account, lots);
        const key = (
          cost == null
            ? [currency]
            : [
                currency,
                cost.currency,
                perUnit(cost),
                cost.date ?? "",
                cost.label ?? "",
              ]
        ).join("\u0000");
        const units = (lots.get(key)?.units ?? new BigNumber(0)).plus(number);
        if (units.isZero()) lots.delete(key);
        else
          lots.set(key, {
            currency,
            ...(cost == null ? {} : { cost: cost.currency }),
            units,
          });
      }
    },
  };
}
