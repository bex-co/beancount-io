import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  averageBookingErrors,
  defaultBookingMethod,
  mayBookAverage,
} from "./average-booking";
import {
  headerNarration,
  indexBlocks,
  transactionPostings,
} from "./block-index";
import {
  bookErrorEntryKey,
  transactionEntryKey,
  unbookedTransactions,
} from "./book-errors";
import { costCurrencyRefusals } from "./cost-currency";
import {
  bookedNumber,
  divideWithPythonDecimalContext,
} from "./decimal-context";
import { restoreEntrySortOrder } from "./entry-sort-order";
import {
  type Decimal,
  postingDecimals,
  type PostingDecimals,
  STOCK_ACCOUNT,
  STOCK_CURRENCY,
} from "./posting-syntax-errors";
import { sourceDateOf } from "./source-date";
import {
  includeTraversalOrder,
  loadedFiles,
  type SourceBlock,
} from "./source-slice";
import { withStockLines } from "./stock-lines";

/**
 * A posting at cost into an account that holds the commodity without a cost,
 * of the opposite sign (w31-routine/203).
 *
 * A sale written without its lot (`-2 QAV @ 25 USD`), or a short sale written
 * that way, leaves the account a position with no cost beside its lots.
 * Beancount reads any later posting at cost into that account as a
 * reduction, because the inventory holds the commodity with the other sign
 * (`Inventory.is_reduced_by`, `booking_full.py:628-633`), and matches it
 * against the positions that have a cost only (lines 642-660). With none
 * matching it refuses the transaction `No position matches`; a STRICT match
 * of one lot books the posting at that lot's cost, into it; several lots, or
 * any match under FIFO, LIFO or HIFO, fail `Ambiguous matches` or `Not
 * enough lots to reduce`, and AVERAGE fails as it always does. The engine
 * looks at the lots alone, finds none of the other sign, and books the
 * posting as a new lot, reporting nothing.
 *
 * {@link uncostedReductionRefusals} reports the transactions stock refuses,
 * for the snapshot to mark them not booked as it marks the ledger's other
 * refusals (w31-routine/183, w31-routine/198), and {@link withMatchedLotCosts} writes the
 * matched lot's cost into the braces of a posting stock books into one, so
 * the engine books it there too. An account opened `"NONE"` takes no part.
 */

const LINE_BREAK = /\r?\n/u;

/** A posting line's account, units currency, and the text after them. */
const POSTING_UNITS = withStockLines(
  new RegExp(
    String.raw`^[ \t]+(?:[*!&#?%][ \t]*|[A-Z][ \t]+)?(${STOCK_ACCOUNT})[ \t]+[-+]?(?:\d[\d,]*)?\.?\d*[ \t]*(${STOCK_CURRENCY})(?![A-Za-z0-9'._-])([^;\r\n]*)`,
    "gmu",
  ),
);

/** What one text writes: each account and currency held at cost, and without. */
interface Written {
  atCost: Set<string>;
  uncosted: Set<string>;
}

const pairKey = (account: string, currency: string) =>
  `${account}\u0000${currency}`;

/** The last texts read, as `cost-currency.ts` keeps its scans. */
const scans = new Map<string, Written>();
const SCANS_KEPT = 8;

function scan(source: string): Written {
  const cached = scans.get(source);
  if (cached !== undefined) return cached;
  const found: Written = { atCost: new Set(), uncosted: new Set() };
  for (const match of source.matchAll(POSTING_UNITS)) {
    const key = pairKey(match[1]!, match[2]!);
    if (match[3]!.includes("{")) found.atCost.add(key);
    else found.uncosted.add(key);
  }
  if (scans.size >= SCANS_KEPT) scans.delete(scans.keys().next().value!);
  scans.set(source, found);
  return found;
}

const accountsCache = new WeakMap<
  FileMap,
  { entryPoint: string; accounts: Set<string> }
>();

/**
 * The accounts whose postings write one currency both at cost and without a
 * cost, in any loaded file: the only ones that can hold the commodity both
 * ways. Most ledgers have none, and skip reading the booked stream.
 */
function accountsHeldBothWays(files: FileMap, entryPoint: string): Set<string> {
  const cached = accountsCache.get(files);
  if (cached?.entryPoint === entryPoint) return cached.accounts;
  const atCost = new Set<string>();
  const uncosted = new Set<string>();
  const loaded = loadedFiles(files, entryPoint);
  // A ledger with no cost spec holds no lot, and its postings go unread.
  const costs = loaded.some((file) => files[file]?.includes("{") === true);
  for (const file of costs ? loaded : []) {
    const written = scan(files[file] ?? "");
    written.atCost.forEach((key) => atCost.add(key));
    written.uncosted.forEach((key) => uncosted.add(key));
  }
  const accounts = new Set<string>();
  for (const key of atCost) {
    if (uncosted.has(key)) accounts.add(key.split("\u0000")[0]!);
  }
  accountsCache.set(files, { entryPoint, accounts });
  return accounts;
}

/**
 * Whether an account may hold a commodity without a cost beside lots of it:
 * one of its posting lines writes the currency with a cost spec and another
 * without one.
 */
export function mayHoldUncostedBesideLots(
  files: FileMap,
  entryPoint: string,
): boolean {
  return accountsHeldBothWays(files, entryPoint).size > 0;
}

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

/** A lot's cost as the engine booked it. */
interface Cost {
  number: BigNumber;
  /** The number as the engine wrote it, its scale kept. */
  text: string;
  currency: string;
  date?: string;
  label?: string;
}

/** One position of an account's inventory, as stock holds it. */
interface Position {
  units: BigNumber;
  currency: string;
  cost?: Cost;
}

/** An account's positions in one currency, and how many lots of each sign. */
interface Holding {
  positions: Map<string, Position>;
  positiveLots: number;
  negativeLots: number;
}

/**
 * Each booked cost read, by the engine's object: a ledger is walked several
 * times a parse, over the same postings.
 */
const costsRead = new WeakMap<object, Cost | null>();

/** A booked cost's per-unit number, `undefined` when it has none. */
function bookedCost(cost: Posting["cost"]): Cost | undefined {
  if (cost == null) return undefined;
  const known = costsRead.get(cost);
  if (known !== undefined) return known ?? undefined;
  const { number } = cost;
  const text =
    number?.kind === "per_unit"
      ? number.value
      : number?.kind === "per_unit_from_total"
        ? number.per_unit
        : undefined;
  const read =
    text === undefined || cost.currency === undefined
      ? null
      : {
          number: new BigNumber(text),
          text,
          currency: cost.currency,
          ...(cost.date === undefined ? {} : { date: cost.date }),
          ...(cost.label === undefined ? {} : { label: cost.label }),
        };
  costsRead.set(cost, read);
  return read ?? undefined;
}

/** A lot's key in its account's inventory, by the cost object read once. */
const lotKeys = new WeakMap<Cost, string>();

function costKey(currency: string, cost: Cost | undefined): string {
  if (cost === undefined) return `${currency}\u0000`;
  let key = lotKeys.get(cost);
  if (key === undefined) {
    key = [
      currency,
      cost.number.toFixed(),
      cost.currency,
      cost.date ?? "",
      cost.label ?? "",
    ].join("\u0000");
    lotKeys.set(cost, key);
  }
  return key;
}

/** Stock's `CURRENCY_ORDER` (`position.py`): these first, the rest by length. */
const CURRENCY_ORDER = ["USD", "EUR", "JPY", "CAD", "GBP", "AUD", "NZD", "CHF"];

function currencyOrder(currency: string): number {
  const at = CURRENCY_ORDER.indexOf(currency);
  return at >= 0 ? at : CURRENCY_ORDER.length + currency.length;
}

/** Stock's `Position.sortkey`, which `str(Inventory)` sorts by. */
function bySortKey(left: Position, right: Position): number {
  return (
    currencyOrder(left.currency) - currencyOrder(right.currency) ||
    ((left.cost?.number ?? new BigNumber(0)).comparedTo(
      right.cost?.number ?? new BigNumber(0),
    ) ??
      0) ||
    (left.cost?.currency ?? "").localeCompare(right.cost?.currency ?? "") ||
    (left.units.comparedTo(right.units) ?? 0)
  );
}

/** Stock's `position.to_string` of a position. */
function positionText(position: Position): string {
  const units = `${position.units.toFixed()} ${position.currency}`;
  const { cost } = position;
  if (cost === undefined) return units;
  return `${units} {${[
    `${cost.text} ${cost.currency}`,
    ...(cost.date === undefined ? [] : [cost.date]),
    ...(cost.label === undefined ? [] : [`"${cost.label}"`]),
  ].join(", ")}}`;
}

/** A `Decimal` as stock's display formatter prints it. */
const decimalText = ({ value, exponent }: Decimal) =>
  value.toFixed(Math.max(0, -exponent));

/** A written cost spec, as stock's grammar holds it after `cost_spec`. */
interface CostSpec {
  /** `null` for Python's `None`, `undefined` for `MISSING`. */
  per: Decimal | null | undefined;
  total: Decimal | null | undefined;
  currency?: string;
  date?: string;
  label?: string;
  /** Where the braces start and end on the posting's line. */
  from: number;
  to: number;
}

const ZERO: Decimal = { value: new BigNumber(0), exponent: 0 };

function costSpecOf(cost: NonNullable<PostingDecimals["cost"]>): CostSpec {
  const { amount } = cost;
  const spec = {
    ...(cost.date === undefined ? {} : { date: cost.date }),
    ...(cost.label === undefined ? {} : { label: cost.label }),
    ...(amount?.currency === undefined ? {} : { currency: amount.currency }),
    from: cost.from,
    to: cost.to,
  };
  if (amount === undefined) return { per: undefined, total: null, ...spec };
  // `{{…}}` holds a total; a `#` in it is refused and its per-unit number
  // ignored (`grammar.py`, `cost_spec`).
  if (cost.total) {
    return {
      per: ZERO,
      total: amount.hashed ? amount.total : amount.per,
      ...spec,
    };
  }
  return {
    per: amount.per,
    total: amount.hashed ? amount.total : null,
    ...spec,
  };
}

/** Stock's `compute_cost_number`: the per-unit cost a spec pins, if any. */
function costNumber(spec: CostSpec, units: Decimal): BigNumber | undefined {
  const { per, total } = spec;
  if (per === undefined || total === undefined) return undefined;
  if (total === null) return per === null ? undefined : per.value;
  const count = units.value.abs();
  const sum =
    per === null ? total.value : total.value.plus(per.value.times(count));
  return divideWithPythonDecimalContext(sum, count);
}

/** Stock's `position.to_string` of a posting whose cost is still a spec. */
function postingText(units: Decimal, currency: string, spec: CostSpec): string {
  const amount: string[] = [];
  if (spec.per != null) amount.push(decimalText(spec.per));
  if (spec.total != null) amount.push("#", decimalText(spec.total));
  if (amount.length > 0 && spec.currency !== undefined) {
    amount.push(spec.currency);
  }
  const parts = [
    ...(amount.length > 0 ? [amount.join(" ")] : []),
    ...(spec.date === undefined ? [] : [spec.date]),
    ...(spec.label === undefined ? [] : [`"${spec.label}"`]),
  ];
  return `${decimalText(units)} ${currency} {${parts.join(", ")}}`;
}

/** Where a posting stock reads as a reduction is written. */
interface Source {
  file: string;
  /** The transaction's first line, 1-based. */
  line: number;
  /** The posting's line, 1-based. */
  postingLine: number;
  units: Decimal;
  spec: CostSpec;
}

/**
 * Finds a booked posting's line: the first transaction on its day, in
 * include order, with its narration and a posting line of its account and
 * units whose cost spec the booked cost fits. A transaction found is claimed,
 * so twins are told apart by order.
 */
function postingLocator(files: FileMap, entryPoint: string) {
  const index = indexBlocks(files);
  const read = new Map<
    string,
    Array<{ line: number; read: PostingDecimals }> | null
  >();
  let days:
    Map<string, Array<{ file: string; block: SourceBlock }>> | undefined;
  const claimed = new Map<DirectiveJson, string>();
  const taken = new Set<string>();
  const day = (date: string) => {
    if (days === undefined) {
      days = new Map();
      for (const file of includeTraversalOrder(files, entryPoint)) {
        for (const block of index.blocks(file)) {
          const dated = sourceDateOf(block.text);
          if (dated === undefined) continue;
          const list = days.get(dated) ?? [];
          list.push({ file, block });
          days.set(dated, list);
        }
      }
    }
    return days.get(date) ?? [];
  };
  const postingsOf = (file: string, block: SourceBlock) => {
    const key = `${file}\u0000${block.startLine}`;
    if (!read.has(key)) {
      read.set(key, transactionPostings(block, postingDecimals));
    }
    return read.get(key)!;
  };
  return (directive: Transaction, posting: Posting): Source | undefined => {
    const units = posting.units!;
    const booked = posting.cost!;
    const fits = (candidate: PostingDecimals) => {
      const { cost } = candidate;
      return (
        cost !== undefined &&
        candidate.account === posting.account &&
        candidate.units.currency === units.currency &&
        candidate.units.number?.value.eq(units.number) === true &&
        (cost.date === undefined || cost.date === booked.date) &&
        (cost.label === undefined || cost.label === booked.label) &&
        (cost.amount?.currency === undefined ||
          cost.amount.currency === booked.currency)
      );
    };
    const own = claimed.get(directive);
    for (const { file, block } of day(directive.date)) {
      const key = `${file}\u0000${block.startLine}`;
      if (own === undefined ? taken.has(key) : own !== key) continue;
      if ((headerNarration(block) ?? "") !== (directive.narration ?? ""))
        continue;
      const postings = postingsOf(file, block);
      const found = postings?.find(({ read }) => fits(read));
      if (found === undefined) continue;
      claimed.set(directive, key);
      taken.add(key);
      return {
        file,
        line: block.startLine + 1,
        postingLine: found.line,
        units: found.read.units.number!,
        spec: costSpecOf(found.read.cost!),
      };
    }
    return undefined;
  };
}

/** What stock makes of one posting it reads as a reduction. */
type Verdict = { refused: string } | { lot: Position & { cost: Cost } };

/** A transaction stock refuses for such a posting, with its message. */
interface Refusal {
  directive: Transaction;
  file: string;
  line: number;
  message: string;
  /** The posting's account. */
  account: string;
}

/** A posting stock books into a lot, at its cost, and where it is written. */
interface IntoLot {
  file: string;
  postingLine: number;
  from: number;
  to: number;
  cost: Cost;
  /** Whether the engine booked it at another cost. */
  differs: boolean;
}

/** Whether two costs are one lot's. */
const sameCost = (left: Cost, right: Cost) =>
  left.number.eq(right.number) &&
  left.currency === right.currency &&
  left.date === right.date &&
  left.label === right.label;

/** 0.25's refusal of a posting at cost that matches no lot (w6/m14). */
const NO_MATCHING_LOT = /^No matching lot for /u;

/**
 * The transactions the engine refused only because a posting at cost matched
 * no lot. Since 0.25 it refuses so a posting stock reads as a reduction of
 * the account's uncosted position; 0.24 booked it as a new lot. Stock's
 * verdict on such a transaction stands in for the engine's.
 */
export function lotlessTransactions(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
): Set<DirectiveJson> {
  const lotless = errors.filter(
    (error) => error.code === "BOOK" && NO_MATCHING_LOT.test(error.message),
  );
  if (lotless.length === 0) return new Set();
  const others = new Set(
    unbookedTransactions(
      errors.filter((error) => !lotless.includes(error)),
      directives,
    ),
  );
  return new Set(
    unbookedTransactions(lotless, directives).filter(
      (directive) => !others.has(directive),
    ),
  );
}

/**
 * Stock's booking of each posting at cost that it reads as a reduction and
 * the engine books as a new lot, over `directives`, the booked stream in
 * stock's order: the accounts' inventories before each transaction. A
 * transaction in `unbooked`, or refused here, holds nothing; one also in
 * `lotless` ({@link lotlessTransactions}) is read for stock's verdict, and
 * holds what stock books into a lot. A posting whose line cannot be found is
 * left as the engine booked it.
 */
function walk(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
  unbooked: ReadonlySet<DirectiveJson>,
  lotless: ReadonlySet<DirectiveJson> = new Set(),
): { refused: Refusal[]; intoLots: IntoLot[] } {
  const found = { refused: [] as Refusal[], intoLots: [] as IntoLot[] };
  const tracked = accountsHeldBothWays(files, entryPoint);
  if (tracked.size === 0) return found;
  const fallback = defaultBookingMethod(files, entryPoint) ?? "STRICT";
  const methods = new Map<string, string>();
  for (const directive of directives) {
    if (directive.type === "open" && tracked.has(directive.account)) {
      methods.set(directive.account, directive.booking ?? fallback);
    }
  }
  const held = new Map<string, Map<string, Holding>>();
  const holding = (account: string, currency: string): Holding => {
    let byCurrency = held.get(account);
    if (byCurrency === undefined) {
      byCurrency = new Map();
      held.set(account, byCurrency);
    }
    let found = byCurrency.get(currency);
    if (found === undefined) {
      found = { positions: new Map(), positiveLots: 0, negativeLots: 0 };
      byCurrency.set(currency, found);
    }
    return found;
  };
  /** Every position of `account`, each currency's in the order it came. */
  const inventory = (account: string): Position[] =>
    [...(held.get(account)?.values() ?? [])].flatMap(({ positions }) => [
      ...positions.values(),
    ]);
  const add = (account: string, position: Position) => {
    const target = holding(account, position.currency);
    const key = costKey(position.currency, position.cost);
    const before = target.positions.get(key);
    const units = (before?.units ?? new BigNumber(0)).plus(position.units);
    if (units.isZero()) target.positions.delete(key);
    else target.positions.set(key, { ...position, units });
    if (position.cost === undefined) return;
    // Count the lots of each sign, which decide whether a posting reduces.
    const count = (of: BigNumber | undefined, by: number) => {
      if (of === undefined || of.isZero()) return;
      if (of.isNegative()) target.negativeLots += by;
      else target.positiveLots += by;
    };
    count(before?.units, -1);
    count(units, 1);
  };
  let locate: ReturnType<typeof postingLocator> | undefined;

  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    if (unbooked.has(directive) && !lotless.has(directive)) continue;
    const intoLots = new Map<Posting, IntoLot>();
    // What the transaction added so far, taken back if stock refuses it.
    const added: Array<[string, Position]> = [];
    let refusal: Refusal | undefined;
    for (const posting of directive.postings) {
      const method = methods.get(posting.account);
      const { units, cost } = posting;
      if (method === undefined || method === "NONE" || !units || !cost) {
        continue;
      }
      // A posting the engine could not fill has an empty number (w31-routine/218).
      const number = bookedNumber(units.number);
      if (number === undefined || number.isZero()) continue;
      const own = holding(posting.account, units.currency);
      // The engine reduces when a lot has the other sign, as stock does.
      if (number.isNegative() ? own.positiveLots > 0 : own.negativeLots > 0) {
        continue;
      }
      const uncosted = own.positions.get(costKey(units.currency, undefined));
      if (
        uncosted === undefined ||
        uncosted.units.isNegative() === number.isNegative()
      ) {
        continue;
      }
      locate ??= postingLocator(files, entryPoint);
      const source = locate(directive, posting);
      if (source === undefined) continue;
      const verdict = reduce(
        source,
        units.currency,
        cost.currency,
        method,
        [...own.positions.values()],
        inventory(posting.account),
      );
      if (verdict === undefined) continue;
      if ("refused" in verdict) {
        refusal = {
          directive,
          file: source.file,
          line: source.line,
          message: verdict.refused,
          account: posting.account,
        };
        break;
      }
      // Stock adds a reduction to the balance it books the next one against.
      const into = { ...verdict.lot, units: number };
      add(posting.account, into);
      added.push([posting.account, into]);
      const booked = bookedCost(cost);
      intoLots.set(posting, {
        file: source.file,
        postingLine: source.postingLine,
        from: source.spec.from,
        to: source.spec.to,
        cost: verdict.lot.cost,
        differs: booked === undefined || !sameCost(booked, verdict.lot.cost),
      });
    }
    if (refusal !== undefined) {
      for (const [account, position] of added) {
        add(account, { ...position, units: position.units.negated() });
      }
      found.refused.push(refusal);
      continue;
    }
    if (lotless.has(directive) && intoLots.size === 0) continue;
    for (const posting of directive.postings) {
      if (!tracked.has(posting.account) || !posting.units?.number) continue;
      if (intoLots.has(posting)) continue;
      const cost = bookedCost(posting.cost);
      if (posting.cost != null && cost === undefined) continue;
      add(posting.account, {
        units: new BigNumber(posting.units.number),
        currency: posting.units.currency,
        ...(cost === undefined ? {} : { cost }),
      });
    }
    found.intoLots.push(...intoLots.values());
  }
  return found;
}

/**
 * Stock's booking of one posting it reads as a reduction against
 * `positions`, the account's positions in its currency, none of whose lots
 * has the other sign (`book_reductions`, `booking_full.py:636-680`, and the
 * methods of `booking_method.py`). `undefined` for a method stock does not
 * name.
 */
function reduce(
  source: Source,
  currency: string,
  bookedCurrency: string | undefined,
  method: string,
  positions: readonly Position[],
  inventory: readonly Position[],
): Verdict | undefined {
  const { spec, units } = source;
  const number = costNumber(spec, units);
  const costCurrency = spec.currency ?? bookedCurrency;
  const matches = positions.filter(
    (position): position is Position & { cost: Cost } =>
      position.cost !== undefined &&
      (number === undefined || position.cost.number.eq(number)) &&
      (costCurrency === undefined || position.cost.currency === costCurrency) &&
      (spec.date === undefined || position.cost.date === spec.date) &&
      (spec.label === undefined || position.cost.label === spec.label),
  );
  const posting = postingText(units, currency, {
    ...spec,
    ...(costCurrency === undefined ? {} : { currency: costCurrency }),
  });
  const listed = matches.map(positionText).join(", ");
  if (matches.length === 0) {
    const balance = [...inventory].sort(bySortKey);
    return {
      refused: `No position matches "${posting}" against balance (${balance
        .map(positionText)
        .join(", ")})`,
    };
  }
  switch (method) {
    case "AVERAGE":
      return { refused: "AVERAGE method is not supported" };
    case "FIFO":
    case "LIFO":
    case "HIFO":
      // Every lot has the posting's own sign, and none reduces it.
      return { refused: `Not enough lots to reduce "${posting}": ${listed}` };
    case "STRICT":
    case "STRICT_WITH_SIZE": {
      if (matches.length > 1) {
        return { refused: `Ambiguous matches for "${posting}": ${listed}` };
      }
      const [lot] = matches;
      if (units.value.abs().gt(lot!.units.abs())) {
        return { refused: `Not enough lots to reduce "${posting}": ${listed}` };
      }
      return { lot: lot! };
    }
    default:
      return undefined;
  }
}

/**
 * The transactions Beancount refuses because a posting at cost reduces a
 * position the account holds without a cost and matches no lot as its
 * method needs (see the module comment), each error on the transaction's
 * first line in stock's words. Stock leaves the transaction out of its
 * entries, so the engine's own errors on it (`replaced`: those on its first
 * line, and a `BOOK` error that names its date and narration alone) give way,
 * and the transactions come back to be marked not booked.
 *
 * `directives` is the booked stream in stock's order, `files` the source the
 * engine booked; `unbooked` the transactions already left out, which hold
 * nothing. `accounts` holds each refused posting's account, in the order of
 * `refused` and `errors`.
 */
export function uncostedReductionRefusals(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
  unbooked: ReadonlySet<DirectiveJson>,
  lotless: ReadonlySet<DirectiveJson> = new Set(),
): {
  errors: BeancountError[];
  refused: DirectiveJson[];
  accounts: string[];
  replaced: Set<BeancountError>;
} {
  const found = {
    errors: [] as BeancountError[],
    refused: [] as DirectiveJson[],
    accounts: [] as string[],
    replaced: new Set<BeancountError>(),
  };
  const { refused } = walk(directives, files, entryPoint, unbooked, lotless);
  if (refused.length === 0) return found;
  const sharing = new Map<string, number>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const key = transactionEntryKey(directive);
    sharing.set(key, (sharing.get(key) ?? 0) + 1);
  }
  for (const { directive, file, line, message, account } of refused) {
    found.refused.push(directive);
    found.accounts.push(account);
    found.errors.push({
      message,
      code: "BOOK",
      phase: "validate",
      hint: null,
      file,
      line,
      column: 1,
      end_line: null,
      end_column: null,
      severity: "error",
    });
    const key = transactionEntryKey(directive);
    for (const error of errors) {
      if (error.severity !== "error" || error.phase === "parse") continue;
      const onIt =
        (error.file === file && error.line === line) ||
        (!error.file &&
          bookErrorEntryKey(error) === key &&
          sharing.get(key) === 1);
      if (onIt) found.replaced.add(error);
    }
  }
  return found;
}

/**
 * `files` with the cost of the lot stock books each such posting into
 * written into its braces (`{}` → `{30 USD, 2026-11-02}`), where the engine
 * booked it at another cost or as a new lot of another date; `undefined`
 * when it booked them all as stock does. Stock books a STRICT posting that
 * matches one lot at that lot's cost, so `1 QAV {}` against `-10 USD` takes
 * the 30 USD lot and does not balance, and `1 QAV {30 USD}` joins the lot
 * bought on its own date. No line moves.
 *
 * `booked` is the engine's booking of `files`: the transactions it failed,
 * and those the ledger refuses for AVERAGE (w31-routine/183) or a cost currency
 * (w31-routine/198), hold nothing.
 */
export function withMatchedLotCosts(
  booked: {
    directives: readonly DirectiveJson[];
    errors: readonly BeancountError[];
  },
  files: FileMap,
  entryPoint: string,
): FileMap | undefined {
  if (!mayHoldUncostedBesideLots(files, entryPoint)) return undefined;
  const directives = restoreEntrySortOrder(
    [...booked.directives],
    files,
    entryPoint,
  );
  const unbooked = new Set([
    ...unbookedTransactions(booked.errors, directives),
    ...(mayBookAverage(files)
      ? averageBookingErrors(directives, files, entryPoint).refused
      : []),
  ]);
  costCurrencyRefusals(
    directives,
    booked.errors,
    files,
    entryPoint,
    unbooked,
  ).refused.forEach((directive) => unbooked.add(directive));
  const { intoLots } = walk(
    directives,
    files,
    entryPoint,
    unbooked,
    lotlessTransactions(booked.errors, directives),
  );
  const lines = new Map<string, string[]>();
  for (const { file, postingLine, from, to, cost, differs } of intoLots) {
    if (!differs) continue;
    let text = lines.get(file);
    if (text === undefined) {
      text = files[file]!.split(LINE_BREAK);
      lines.set(file, text);
    }
    const line = text[postingLine - 1]!;
    const written = [
      `${cost.text} ${cost.currency}`,
      ...(cost.date === undefined ? [] : [cost.date]),
      ...(cost.label === undefined
        ? []
        : [`"${cost.label.replace(/["\\]/gu, "\\$&")}"`]),
    ].join(", ");
    text[postingLine - 1] =
      `${line.slice(0, from)}{${written}}${line.slice(to)}`;
  }
  if (lines.size === 0) return undefined;
  const result: FileMap = { ...files };
  for (const [file, text] of lines) {
    result[file] = rejoin(files[file]!, text);
  }
  return result;
}

/** `lines` joined with the line breaks `original` used, each one kept. */
function rejoin(original: string, lines: readonly string[]): string {
  const breaks = original.match(/\r?\n/gu) ?? [];
  return lines.map((line, index) => line + (breaks[index] ?? "")).join("");
}
