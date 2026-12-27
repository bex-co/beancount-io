import BigNumber from "bignumber.js";
import { accountPredicate } from "./account-matcher";
import { inPythonContext, plain, pythonQuotient } from "./python-decimal";
import { resolveConversionTarget } from "./report-conversion";

/**
 * Holdings groups composed from one fixed BQL detail query, mirroring
 * `bea report holdings` (`cli/src/bea_engine/report.py`).
 *
 * Fava's API has no holdings endpoint and its hierarchy balances aggregate
 * cost without the per-lot linkage, so the service asks the same question
 * the dashboard's holdings page asks — per-(account, commodity, cost
 * currency) units, book value, market value, and quote — and groups the
 * rows here, where the CLI's exact account matcher and grouping rules
 * apply. Quotes pin at today and come from the ledger's `price` directives
 * alone, the price source stock beancount and the statements use (w23-routine/m41,
 * w1/229): the BQL engine also derives a price from every `@` annotation,
 * which valued a sold lot's remaining units at the sale price while the
 * balance sheet and net worth said the price was missing. Entry
 * time-scoping has no BQL form, so this read takes no `time` input.
 */

export type HoldingsGrouping = "account" | "commodity";

type HoldingsMoney = { number: string; currency: string };

type HoldingsGroup = {
  account?: string;
  accounts?: string[];
  commodity: string;
  units: HoldingsMoney;
  /**
   * Null when part of the group was bought with a price but no cost, or when
   * its long and short lots net to zero units (w5/947, w1/292).
   */
  average_cost: HoldingsMoney | null;
  cost_basis: HoldingsMoney | null;
  market_value: HoldingsMoney;
  price: HoldingsMoney | null;
};

export type HoldingsResult = {
  group_by: HoldingsGrouping;
  groups: HoldingsGroup[];
  totals: {
    cost_basis: Record<string, string>;
    market_value: Record<string, string>;
  };
  /** False when a group's basis is unknown: `totals.cost_basis` leaves it out. */
  cost_basis_complete: boolean;
  valuation: "complete" | "partial";
  missing_prices: { from: string; to: string }[];
  missing_price_summary: string[];
  /** ISO date the quotes are looked up at (today). */
  as_of: string;
};

type HoldingsColumn =
  | "account"
  | "currency"
  | "cost_currency"
  | "units"
  | "book_value"
  | "price"
  | "conv_rate"
  | "direct_price"
  | "price_date"
  | "direct_date";

/**
 * The detail query: units and book value per lot, so per-(account, commodity,
 * cost currency) lot group. Fixed text, no interpolation. A lot is one row so
 * that a sold one (zero units) is told apart from a long and a short lot that
 * are both still held and net to zero (w5/947, w1/292): the group's own net
 * units cannot tell them apart. The market value and the quotes are not asked
 * of the engine; {@link valueHoldingRows} derives them from the price
 * directives, so the engine's implied prices never reach a holdings figure.
 */
export function holdingsDetailQuery(): string {
  const lot =
    "account, currency, cost_currency, cost_number, cost_date, cost_label";
  return (
    `SELECT ${lot}, units(sum(position)) AS units, ` +
    "cost(sum(position)) AS book_value " +
    `GROUP BY ${lot} ORDER BY ${lot}`
  );
}

/**
 * The ledger's explicit `price` directives, oldest first. Both stock beanquery
 * and the engine list only directives here, never an `@` annotation's implied
 * price (checked in the oracle fixtures, `scripts/bql-oracle`). The shell
 * drops a zero amount from its `{ currency: number }` cell, so the quote
 * currency rides alongside: `price DEAD 0 USD` is a quote of zero, not none
 * (w1/292). The engine lists one day's rows by base currency, and within a
 * base in the ledger's order (pinned in the ledger service's
 * `verify-rustledger.ts`), so a same-direction duplicate's later line comes
 * later, by line number alone when the two quotes are in two files, as in
 * stock (w31-routine/177); which direction wins a day quoted both ways is not left to
 * that order (w31-routine/166).
 */
export const HOLDINGS_PRICES_QUERY =
  "SELECT date, currency, amount, currency(amount) AS quote FROM prices ORDER BY date";

/**
 * Every currency a posting price is quoted in. With the operating currencies,
 * the cost currencies, and the `price` directives' quote currencies, these are
 * the ledger's money: an uncosted balance in one is cash, not a holding
 * (w1/253, the CLI's `_money_currencies`).
 */
export const HOLDINGS_PRICE_CURRENCIES_QUERY =
  "SELECT DISTINCT currency(price) AS price_currency";

/**
 * Resolve the conversion target: an explicit currency, `units` for none,
 * or the ledger's single operating currency when omitted — the CLI's
 * default. The BQL path cannot honor Fava's cost/value modes, so only
 * `units` joins currencies here.
 */
export function resolveHoldingsConversion(
  conversion: string | undefined,
  operatingCurrencies: string[],
): string | null {
  return resolveConversionTarget(conversion, operatingCurrencies, []);
}

type BqlCell = string | number | boolean | null | Record<string, unknown>;

/** One decimal out of a `{ currency: "number" }` money map, or null. */
function moneyIn(cell: BqlCell | undefined, currency: string): string | null {
  if (typeof cell !== "object" || cell === null || Array.isArray(cell)) {
    return null;
  }
  const raw = cell[currency];
  if (typeof raw !== "string" || raw === "") return null;
  try {
    return new BigNumber(raw).toString();
  } catch {
    return null;
  }
}

/**
 * A lot's book value in its cost currency. The money map drops a zero amount,
 * and stock beanquery's `cost(sum(position))` is an empty inventory there too,
 * so a lot bought at a zero cost (an airdrop at `{0 USD}`) reads `{}`: a basis
 * of 0, as `bea` sums it, not a row to skip (w31-routine/354). A sold lot reads `{}`
 * as well; its empty units cell is what leaves it out.
 */
function basisIn(cell: BqlCell | undefined, held: string): string | null {
  if (
    typeof cell === "object" &&
    cell !== null &&
    !Array.isArray(cell) &&
    !Object.hasOwn(cell, held)
  ) {
    return "0";
  }
  return moneyIn(cell, held);
}

/** A quote cell (Decimal renders as a JSON number) as a decimal string. */
function quoteIn(cell: BqlCell | undefined): string | null {
  if (typeof cell === "number") {
    return Number.isFinite(cell) ? String(cell) : null;
  }
  if (typeof cell === "string" && cell !== "") {
    try {
      return new BigNumber(cell).toString();
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * One price row's `[quote currency, rate]` pairs. A zero rate's amount cell
 * comes back empty, so its currency is read from the `quote` column.
 */
function quotesOf(row: BqlCell[]): [string, string][] {
  const [, , amount, quote] = row;
  if (typeof amount !== "object" || amount === null || Array.isArray(amount)) {
    return [];
  }
  const pairs = Object.entries(amount).map(
    ([currency, number]): [string, string] => [currency, String(number)],
  );
  if (pairs.length === 0 && typeof quote === "string" && quote !== "") {
    return [[quote, "0"]];
  }
  return pairs;
}

/** A quote and the date of the directive it came from. */
type Quote = { date: string; rate: BigNumber };

/** One pair's quotes on one day: the last of each direction, and how many. */
type PriceDay = {
  forward?: BigNumber;
  reverse?: BigNumber;
  forwardCount: number;
  reverseCount: number;
};

/**
 * The latest quote on or before `asOf` for each pair, from the pair's own
 * directives or its inverse's, with each pair's days settled by the shared
 * reciprocal rule (`bea_engine.ledger.prices.settle_price_days`, w5/556 +
 * w5/740; the ledger service's `settlePriceDays`): a day quoted in one
 * direction keeps its quote. A day quoted in both is won by the direction
 * quoted less often up to that day, and a tie favors the quote from the
 * alphabetically later currency, so line order never decides it (w31-routine/166).
 * The winning quote stays exact in its own direction; only the other
 * direction divides. Within one direction and day the last line still wins.
 *
 * One entry per pair is kept, so a ledger with years of daily quotes costs
 * one pass, not a list per directive. A zero quote counts, as in the CLI's
 * price map: a delisted share quoted at `0 USD` is worth nothing, not its
 * cost or an older quote (w1/292). It has no inverse, so the reverse pair
 * keeps its previous rate. A currency is worth 1 of itself, undated, as in
 * Beancount's price map (w31-routine/141).
 */
function priceLookup(priceRows: BqlCell[][], asOf: string) {
  // (first, second) in alphabetical order -> date -> that day's quotes.
  const pairs = new Map<string, Map<string, PriceDay>>();
  for (const row of priceRows) {
    const [date, base] = row;
    if (typeof date !== "string" || date > asOf || typeof base !== "string") {
      continue;
    }
    for (const [quote, number] of quotesOf(row)) {
      const rate = new BigNumber(number);
      if (!rate.isFinite() || quote === base) continue;
      const forward = base < quote;
      const key = JSON.stringify(forward ? [base, quote] : [quote, base]);
      const days = pairs.get(key) ?? new Map<string, PriceDay>();
      pairs.set(key, days);
      const day = days.get(date) ?? { forwardCount: 0, reverseCount: 0 };
      days.set(date, day);
      // Rows keep the ledger's order within one direction and day (the
      // engine sorts the prices table by date and base currency, stably), so
      // the later row is the later line, across files too (w31-routine/177).
      if (forward) {
        day.forward = rate;
        day.forwardCount += 1;
      } else {
        day.reverse = rate;
        day.reverseCount += 1;
      }
    }
  }
  const latest = new Map<string, Quote>();
  for (const [key, days] of pairs) {
    const [first, second] = JSON.parse(key) as [string, string];
    // Quotes in each direction up to and including the day being settled.
    let forwardSeen = 0;
    let reverseSeen = 0;
    for (const date of [...days.keys()].sort()) {
      const day = days.get(date)!;
      forwardSeen += day.forwardCount;
      reverseSeen += day.reverseCount;
      const reverseWins =
        day.reverse !== undefined &&
        (day.forward === undefined || reverseSeen <= forwardSeen);
      const [base, quote, rate] = reverseWins
        ? [second, first, day.reverse!]
        : [first, second, day.forward!];
      latest.set(JSON.stringify([base, quote]), { date, rate });
      if (!rate.isZero()) {
        latest.set(JSON.stringify([quote, base]), {
          date,
          rate: pythonQuotient(1, rate),
        });
      }
    }
  }
  return (base: string, quote: string): Quote | null =>
    base === quote
      ? { date: "", rate: new BigNumber(1) }
      : (latest.get(JSON.stringify([base, quote])) ?? null);
}

/**
 * Add the quote, the conversion rate and the quote in the conversion currency
 * to each detail row from the ledger's price directives (w1/229). A lot with
 * no quote is valued at cost, as the composer reports; a conversion with no
 * quote leaves the lot in its held currency, as the composer reports too. The
 * third column is the commodity's own quote in the conversion currency, which
 * the composer values the lot at when there is one (w1/290). The last two are
 * the dates of the two quotes, so a group merged from lots costed in different
 * currencies keeps its latest (w1/292). No market value is added here: the
 * composer sums a group's lots before it multiplies by a quote, as `bea` does,
 * so each product rounds once per group (w31-routine/314).
 */
export function valueHoldingRows(params: {
  columns: string[];
  rows: BqlCell[][];
  prices: BqlCell[][];
  conversionTarget: string | null;
  asOf: string;
}): { columns: string[]; rows: BqlCell[][] } {
  const { columns, rows, prices, conversionTarget, asOf } = params;
  const quote = priceLookup(prices, asOf);
  const at = (name: string): number => columns.indexOf(name);
  return {
    columns: [
      ...columns,
      "price",
      "conv_rate",
      "direct_price",
      "price_date",
      "direct_date",
    ],
    rows: rows.map((row) => {
      const commodity = row[at("currency")];
      const held = row[at("cost_currency")];
      if (
        typeof commodity !== "string" ||
        typeof held !== "string" ||
        moneyIn(row[at("units")], commodity) === null ||
        basisIn(row[at("book_value")], held) === null
      ) {
        return [...row, "", "", "", "", ""];
      }
      const price = quote(commodity, held);
      const converts = conversionTarget !== null && conversionTarget !== held;
      const rate = converts ? quote(held, conversionTarget) : null;
      const direct = converts ? quote(commodity, conversionTarget) : null;
      return [
        ...row,
        price === null ? "" : plain(price.rate),
        rate === null ? "" : plain(rate.rate),
        direct === null ? "" : plain(direct.rate),
        price?.date ?? "",
        direct?.date ?? "",
      ];
    }),
  };
}

/** Cells naming the currencies in a column, e.g. the posting price query's. */
function currenciesIn(rows: BqlCell[][]): string[] {
  return rows.flatMap(([cell]) =>
    typeof cell === "string" && cell !== "" ? [cell] : [],
  );
}

/**
 * The currencies this ledger uses as money: the operating currencies and every
 * currency a lot is costed in, since the currency paid for holdings settles
 * them. Being quoted in does not make a commodity money — a USD ledger pricing
 * `ETH` in `BTC`, by a directive or a posting price, still holds BTC as an
 * investment (w1/255). Only a ledger that declares no operating currency also
 * counts every posting-price and price-directive quote currency (w1/253).
 * Across the whole ledger, so the account filter does not change what is
 * cash. The CLI's rule.
 */
function moneyCurrencies(
  rows: BqlCell[][],
  heldAt: number,
  prices: BqlCell[][],
  priceCurrencies: BqlCell[][],
  operating: readonly string[],
): Set<string> {
  const money = new Set<string>(operating);
  for (const row of rows) {
    const held = row[heldAt];
    if (typeof held === "string" && held !== "") money.add(held);
  }
  if (operating.length > 0) return money;
  for (const quote of currenciesIn(priceCurrencies)) money.add(quote);
  for (const row of prices) {
    for (const [quote] of quotesOf(row)) money.add(quote);
  }
  return money;
}

/** Currencies `commodity` is quoted in by a directive, either direction. */
function quoteCurrencies(prices: BqlCell[][], commodity: string): string[] {
  const found = new Set<string>();
  for (const row of prices) {
    const base = row[1];
    for (const [quote] of quotesOf(row)) {
      if (base === commodity) found.add(quote);
      if (quote === commodity && typeof base === "string") found.add(base);
    }
  }
  return [...found].sort();
}

/**
 * What prices `commodity` when no directive ever quotes it in `quote`:
 * " (KES is priced in EUR only; …)", or "". The CLI's `_other_quotes_hint`
 * (w1/731): the currencies named are those directives give the commodity's
 * price in, at any date, and the operating currencies its price can be read
 * back from (`price USD 129 KES`). Any other pair written the other way round
 * goes unnamed, and "only" with it: `price AAPL 220 USD` does not price USD in
 * AAPL. A quote of zero has no inverse, so it is no price read back.
 */
function otherQuotesHint(
  prices: BqlCell[][],
  operating: readonly string[],
  commodity: string,
  quote: string,
): string {
  const named = new Set<string>();
  const inverted = new Set<string>();
  for (const row of prices) {
    const base = row[1];
    if (typeof base !== "string") continue;
    for (const [currency, number] of quotesOf(row)) {
      if (currency === base) continue;
      if (base === commodity) named.add(currency);
      else if (currency === commodity && !new BigNumber(number).isZero()) {
        (operating.includes(base) ? named : inverted).add(base);
      }
    }
  }
  // Quoted after the as-of date, the pair needs an earlier price, not another.
  if (named.size === 0 || named.has(quote) || inverted.has(quote)) return "";
  const names = [...named].sort();
  const listed =
    names.length === 1
      ? names[0]!
      : `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;
  const only = [...inverted].every((name) => named.has(name)) ? " only" : "";
  return ` (${commodity} is priced in ${listed}${only}; add a direct ${commodity} price in ${quote})`;
}

/** The quotes one lot group is valued at, as of the as-of date. */
type GroupQuotes = {
  /** The commodity's quote in its cost currency. */
  price: Quote | null;
  /** The cost currency's quote in the conversion currency. */
  rate: BigNumber | null;
  /** The commodity's quote in the conversion currency. */
  direct: Quote | null;
};

/**
 * One lot group before it is valued, the CLI's `lots`: a scope's lots of one
 * commodity costed in one currency, their units and basis summed as `Decimal`
 * sums them. Uncosted units join it when a quote values them (w1/253,
 * w1/314); an uncosted group of its own has no cost currency until valued.
 */
type LotGroup = {
  units: BigNumber;
  basis: BigNumber;
  accounts: Set<string>;
  /** False once a position bought with a price but no cost joins (w1/253). */
  basisKnown: boolean;
  /** The quotes the detail rows carry; null for an uncosted group. */
  quotes: GroupQuotes | null;
};

/** One lot group valued at the as-of date, the CLI's `_ValuedHolding`. */
type ValuedLot = {
  market: BigNumber;
  /** The currency the market value and its quote are in. */
  currency: string;
  /** The quote behind the market value; null at cost. */
  price: BigNumber | null;
  /** The date of the directive behind `price`; "" at cost or at 1. */
  priceDate: string;
  basis: BigNumber;
  /** The currency the basis is in: still the cost currency without its rate. */
  basisCurrency: string;
};

/** A valued lot group with what its holding row sums and shows. */
type HoldingPart = ValuedLot & {
  scope: string[];
  commodity: string;
  units: BigNumber;
  accounts: Set<string>;
  basisKnown: boolean;
};

/**
 * Value one lot group, the CLI's `_value_holding`, each product rounded as
 * `Decimal` rounds it (w31-routine/314). A quote in the requested currency values the
 * group directly, as Beancount's own conversion does (w5/1033, w1/290):
 * routed through the cost currency, a lot with no quote there was valued at
 * cost, and an older one there misvalued it. The basis still converts through
 * the cost currency; without that rate it stays in it beside the market value
 * (w5/1117), a missing rate while there is a basis to convert. Without a
 * direct quote the group values through its cost currency: at its quote
 * there, else at cost, converted when the leg has a rate.
 */
function valueLot(group: {
  units: BigNumber;
  basis: BigNumber;
  basisKnown: boolean;
  quotes: GroupQuotes;
  commodity: string;
  held: string;
  target: string | null;
  miss: (from: string, to: string) => void;
}): ValuedLot {
  const { units, basis, basisKnown, commodity, held, target, miss } = group;
  const { price, rate, direct } = group.quotes;
  if (target === null || target === held || direct === null) {
    const market =
      price === null ? basis : inPythonContext(units.times(price.rate));
    if (price === null) miss(commodity, held);
    const unconverted = {
      market,
      currency: held,
      price: price?.rate ?? null,
      priceDate: price?.date ?? "",
      basis,
      basisCurrency: held,
    };
    if (target === null || target === held) return unconverted;
    if (rate === null) {
      miss(held, target);
      return unconverted;
    }
    return {
      market: inPythonContext(market.times(rate)),
      currency: target,
      price: price === null ? null : inPythonContext(price.rate.times(rate)),
      priceDate: price?.date ?? "",
      basis: inPythonContext(basis.times(rate)),
      basisCurrency: target,
    };
  }
  if (rate === null && basisKnown) miss(held, target);
  return {
    market: inPythonContext(units.times(direct.rate)),
    currency: target,
    price: direct.rate,
    priceDate: direct.date,
    basis: rate === null ? basis : inPythonContext(basis.times(rate)),
    basisCurrency: rate === null ? held : target,
  };
}

/** A cell's ISO date, or "" for none. */
function dateIn(cell: BqlCell | undefined): string {
  return typeof cell === "string" ? cell : "";
}

/** A detail row's quotes, as {@link valueHoldingRows} added them. */
function rowQuotes(
  row: BqlCell[],
  at: (name: HoldingsColumn) => number,
): GroupQuotes {
  const quoted = (number: HoldingsColumn, date: HoldingsColumn) => {
    const rate = quoteIn(row[at(number)]);
    return rate === null
      ? null
      : { date: dateIn(row[at(date)]), rate: new BigNumber(rate) };
  };
  const rate = quoteIn(row[at("conv_rate")]);
  return {
    price: quoted("price", "price_date"),
    rate: rate === null ? null : new BigNumber(rate),
    direct: quoted("direct_price", "direct_date"),
  };
}

/**
 * Holdings in the order and arithmetic of `bea report holdings` (`_holdings`
 * and `_merged_holding`): lots are summed into groups per scope, commodity
 * and cost currency, uncosted units join a group, each group is valued once,
 * and groups valued into the same currencies under a conversion are merged.
 * Every sum, product and quotient rounds to Python's `Decimal` context, so a
 * figure that goes through an inverse quote or an average cost reads the
 * CLI's 28 digits, not BigNumber's 20 decimal places (w31-routine/314).
 */
export function composeHoldings(params: {
  columns: string[];
  rows: BqlCell[][];
  groupBy: HoldingsGrouping;
  account: string | undefined;
  roots: readonly string[];
  /**
   * The ledger's Assets and Liabilities root names. A balance under any other
   * root is a flow, not a holding, whether it has no cost (`Expenses:Travel
   * 100 EUR @ 1.1 USD`, w1/256) or is a lot that left with one, such as coin
   * that paid a network fee (w1/734): the CLI's rule.
   */
  positionRoots: readonly string[];
  conversionTarget: string | null;
  asOf: string;
  /** The price directives, as for {@link valueHoldingRows}. */
  prices?: BqlCell[][];
  /** {@link HOLDINGS_PRICE_CURRENCIES_QUERY}'s rows. */
  priceCurrencies?: BqlCell[][];
  operatingCurrencies?: readonly string[];
}): HoldingsResult {
  const { columns, rows, groupBy, account, roots, conversionTarget, asOf } =
    params;
  const prices = params.prices ?? [];
  const operating = params.operatingCurrencies ?? [];
  const at = (name: HoldingsColumn): number => columns.indexOf(name);
  const inScope = accountPredicate(
    account,
    roots,
    rows
      .map((row) => row[at("account")])
      .filter((name): name is string => typeof name === "string"),
  );
  const lookup = priceLookup(prices, asOf);
  const money = moneyCurrencies(
    rows,
    at("cost_currency"),
    prices,
    params.priceCurrencies ?? [],
    operating,
  );
  // (scope..., commodity, cost currency) -> one lot group, "" as the cost
  // currency of an uncosted one.
  const lots = new Map<string, LotGroup>();
  // (scope..., commodity) -> [units, accounts]: uncosted, non-cash positions
  // (`3 AAPL @ 200 USD`), holdings with an unknown basis (w1/253).
  const uncosted = new Map<string, [BigNumber, Set<string>]>();
  // Each missing leg remembers how its holdings are shown without it: a
  // costed lot at cost, an uncosted position with no quote in its own units
  // (w1/266). One leg can cover both kinds under per-account grouping.
  const missing = new Map<string, { from: string; to: string }>();
  const atCost = new Set<string>();
  const inUnits = new Set<string>();
  const miss = (from: string, to: string, uncostedLeg = false): void => {
    const id = `${from}→${to}`;
    missing.set(id, { from, to });
    (uncostedLeg ? inUnits : atCost).add(id);
  };
  const shownAs = (from: string, to: string): string => {
    const id = `${from}→${to}`;
    if (!inUnits.has(id)) return "valued at cost";
    if (!atCost.has(id)) return "shown in units";
    return "costed lots valued at cost, the rest shown in units";
  };

  for (const row of rows) {
    const name = row[at("account")];
    const commodity = row[at("currency")];
    const held = row[at("cost_currency")];
    if (
      typeof name !== "string" ||
      name === "" ||
      typeof commodity !== "string" ||
      commodity === ""
    ) {
      continue;
    }
    if (!params.positionRoots.includes(name.split(":", 1)[0]!)) continue;
    if (!inScope(name)) continue;
    const scope = groupBy === "account" ? [name] : [];
    if (typeof held !== "string" || held === "") {
      // Cash is told apart by its commodity, not by a missing cost: the
      // CLI's rule (w1/253).
      if (money.has(commodity)) continue;
      const amount = moneyIn(row[at("units")], commodity);
      if (amount === null || new BigNumber(amount).isZero()) continue;
      const pendingKey = JSON.stringify([...scope, commodity]);
      const pending = uncosted.get(pendingKey);
      if (pending === undefined) {
        uncosted.set(pendingKey, [new BigNumber(amount), new Set([name])]);
      } else {
        pending[0] = inPythonContext(pending[0].plus(amount));
        pending[1].add(name);
      }
      continue;
    }
    const units = moneyIn(row[at("units")], commodity);
    const basis = basisIn(row[at("book_value")], held);
    if (units === null || basis === null) continue;
    const unitsBN = new BigNumber(units);
    // A lot with no units left is sold. Its group is left out only when
    // every lot is: a long and a short lot netting to zero are both held.
    if (unitsBN.isZero()) continue;
    const key = JSON.stringify([...scope, commodity, held]);
    const found = lots.get(key);
    if (found === undefined) {
      // The first lot as booked, not `0 + x`, as the CLI starts each sum.
      lots.set(key, {
        units: unitsBN,
        basis: new BigNumber(basis),
        accounts: new Set([name]),
        basisKnown: true,
        quotes: rowQuotes(row, at),
      });
    } else {
      found.units = inPythonContext(found.units.plus(unitsBN));
      found.basis = inPythonContext(found.basis.plus(basis));
      found.accounts.add(name);
    }
  }

  for (const [pendingKey, [unitsBN, names]] of uncosted) {
    const prefix = JSON.parse(pendingKey) as string[];
    const commodity = prefix[prefix.length - 1]!;
    const costed = [...lots.keys()].filter(
      (key) =>
        JSON.stringify((JSON.parse(key) as string[]).slice(0, -1)) ===
        pendingKey,
    );
    // Joins the one costed group of its commodity only when a quote values
    // these units: one in the requested currency, or in that group's cost
    // currency when none is requested. A group without it is valued at its
    // basis or through its cost currency, which they do not have, so they
    // keep their own row in units, as in another account (w1/314, w1/731, the
    // CLI's rule).
    const found = costed.length === 1 ? costed[0]! : undefined;
    if (
      found !== undefined &&
      lookup(
        commodity,
        conversionTarget ?? (JSON.parse(found) as string[]).at(-1)!,
      ) !== null
    ) {
      const group = lots.get(found)!;
      group.units = inPythonContext(group.units.plus(unitsBN));
      for (const n of names) group.accounts.add(n);
      group.basisKnown = false;
      continue;
    }
    lots.set(JSON.stringify([...prefix, ""]), {
      units: unitsBN,
      basis: new BigNumber(0),
      accounts: names,
      basisKnown: false,
      quotes: null,
    });
  }

  // Valued groups by the row they show in, in the CLI's order. Under a
  // conversion the row is the scope, the commodity, and the currencies the
  // market value and basis came out in, so lots costed in USD and EUR that
  // both value into USD are one holding (w1/288), but a lot whose basis had
  // no rate stays apart from one whose basis converted; otherwise it is the
  // lot group's own key, one row per cost currency.
  const shown = new Map<string, HoldingPart[]>();
  const ordered = [...lots.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [key, group] of ordered) {
    const parts = JSON.parse(key) as string[];
    const scope = parts.slice(0, -2);
    const commodity = parts[parts.length - 2]!;
    let held = parts[parts.length - 1]!;
    let quotes = group.quotes;
    if (quotes === null) {
      // No cost currency to value into. Under a conversion the requested
      // currency is the only one, as the statements convert units held
      // without a cost: the step through a second currency belongs to a lot
      // costed in it (w1/731). A position in the requested currency is
      // already in it, at 1 (w31-routine/141). Without a conversion it is the
      // first operating currency (or other currency the commodity is quoted
      // in) with a quote, as Fava's `at_value`.
      const candidates =
        conversionTarget !== null
          ? [conversionTarget]
          : [
              ...new Set([...operating, ...quoteCurrencies(prices, commodity)]),
            ].filter((currency) => currency !== commodity);
      const into = candidates.find(
        (currency) => lookup(commodity, currency) !== null,
      );
      if (into === undefined) {
        if (candidates.length > 0) miss(commodity, candidates[0]!, true);
        // Nothing to value into: the position stays in its units.
        shown.set(key, [
          {
            ...group,
            scope,
            commodity,
            market: group.units,
            currency: commodity,
            price: null,
            priceDate: "",
            basisCurrency: commodity,
          },
        ]);
        continue;
      }
      held = into;
      quotes = { price: lookup(commodity, held), rate: null, direct: null };
    }
    const valued = valueLot({
      ...group,
      quotes,
      commodity,
      held,
      target: conversionTarget,
      miss,
    });
    const row =
      conversionTarget === null
        ? key
        : JSON.stringify([
            ...scope,
            commodity,
            valued.currency,
            valued.basisCurrency,
          ]);
    const part = { ...group, ...valued, scope, commodity };
    const same = shown.get(row);
    if (same === undefined) shown.set(row, [part]);
    else same.push(part);
  }

  const groups: HoldingsGroup[] = [];
  const totals = {
    cost_basis: new Map<string, BigNumber>(),
    market_value: new Map<string, BigNumber>(),
  };
  const total = (
    column: keyof typeof totals,
    currency: string,
    value: BigNumber,
  ): void => {
    totals[column].set(
      currency,
      inPythonContext(
        (totals[column].get(currency) ?? new BigNumber(0)).plus(value),
      ),
    );
  };
  for (const [head, ...rest] of shown.values()) {
    const first = head!;
    // Summed from the first part, as the CLI's `_merged_holding` sums them.
    let { units, market, basis, basisKnown } = first;
    const accounts = new Set(first.accounts);
    // The latest quote wins, a quote beats none, and of two on one day the
    // first part keeps its own: the lot costed in the alphabetically first
    // currency, as the CLI lists its parts (w1/292).
    let quoted = first;
    for (const part of rest) {
      units = inPythonContext(units.plus(part.units));
      market = inPythonContext(market.plus(part.market));
      basis = inPythonContext(basis.plus(part.basis));
      basisKnown &&= part.basisKnown;
      for (const name of part.accounts) accounts.add(name);
      if (part.priceDate > quoted.priceDate) quoted = part;
    }
    const { scope, commodity, currency, basisCurrency } = first;
    // Lots still held whose units net to zero (+2 long, -2 short) are a
    // holding with a basis but no average cost (w5/947, w1/292).
    groups.push({
      ...(groupBy === "account"
        ? { account: scope[0]! }
        : { accounts: [...accounts].sort() }),
      commodity,
      units: { number: plain(units), currency: commodity },
      average_cost:
        basisKnown && !units.isZero()
          ? {
              number: plain(pythonQuotient(basis, units)),
              currency: basisCurrency,
            }
          : null,
      cost_basis: basisKnown
        ? { number: plain(basis), currency: basisCurrency }
        : null,
      market_value: { number: plain(market), currency },
      price:
        quoted.price === null
          ? null
          : { number: plain(quoted.price), currency },
    });
    if (basisKnown) total("cost_basis", basisCurrency, basis);
    total("market_value", currency, market);
  }

  const legs = [...missing.values()].sort((a, b) =>
    a.from < b.from || (a.from === b.from && a.to < b.to) ? -1 : 1,
  );
  return {
    group_by: groupBy,
    groups,
    totals: {
      cost_basis: Object.fromEntries(
        [...totals.cost_basis.entries()].map(([code, value]) => [
          code,
          plain(value),
        ]),
      ),
      market_value: Object.fromEntries(
        [...totals.market_value.entries()].map(([code, value]) => [
          code,
          plain(value),
        ]),
      ),
    },
    cost_basis_complete: groups.every((group) => group.cost_basis !== null),
    valuation: legs.length > 0 ? "partial" : "complete",
    missing_prices: legs,
    missing_price_summary: legs.map(
      ({ from, to }) =>
        `${from} has no ${to} quote at ${asOf}; ${shownAs(from, to)}` +
        otherQuotesHint(prices, operating, from, to),
    ),
    as_of: asOf,
  };
}
