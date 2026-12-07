import BigNumber from "bignumber.js";
import type { DirectiveJson, MetaValueJson } from "@rustledger/wasm";
import { collectLedgerAccounts } from "./account-list";
import { writtenScale } from "./decimal-context";
import { documentFilePath } from "./document-validation";
import {
  END_OF_YEAR,
  fiscalYearEndOf,
  fiscalYearOf,
  type FiscalYearEndOption,
} from "./fiscal-year";
import {
  isUncategorizedDirective,
  isUnbookedDirective,
} from "./plugins/provenance";
import type { IntervalWindow } from "./interval-series";
import { settlePriceDays, type PriceQuote } from "./price-map";
import { directiveStringList } from "./source-slice";

/**
 * Pure directive-walk reports over a parsed `DirectiveJson[]` — the Tier-2
 * building blocks for the fava_api endpoints that Fava derived by iterating
 * entries (attributes, per-type counts, events, documents). No WASM at call
 * time, so these are unit-tested directly against directive fixtures.
 */

/** Count directives by type — parity for `getLedgerEntriesCountPerType`. */
export function entriesCountPerType(
  directives: DirectiveJson[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  directives.forEach((directive) => {
    counts[directive.type] = (counts[directive.type] ?? 0) + 1;
  });
  return counts;
}

export interface LedgerAttributes {
  accounts: string[];
  payees: string[];
  narrations: string[];
  tags: string[];
  links: string[];
  years: string[];
  currencies: string[];
}

const RANK_DECAY_RATE = Math.log(2) / 365;
const PYTHON_ORDINAL_AT_UNIX_EPOCH = 719_163;

/** Faithful port of Fava's `ExponentialDecayRanker`. */
class ExponentialDecayRanker {
  private readonly scores = new Map<string, number>();

  constructor(private readonly list?: string[]) {}

  update(item: string, isoDate: string): void {
    const current = this.scores.get(item) ?? 0;
    const unixDays = Math.floor(
      Date.parse(`${isoDate}T00:00:00Z`) / 86_400_000,
    );
    const datedScore =
      (unixDays + PYTHON_ORDINAL_AT_UNIX_EPOCH) * RANK_DECAY_RATE;
    const higher = Math.max(current, datedScore);
    const lower = Math.min(current, datedScore);
    this.scores.set(item, higher + Math.log1p(Math.exp(lower - higher)));
  }

  sort(): string[] {
    const values = this.list ?? [...this.scores.keys()];
    return [...values].sort(
      (left, right) =>
        (this.scores.get(right) ?? 0) - (this.scores.get(left) ?? 0),
    );
  }
}

/**
 * Port of Fava's `get_active_years`: the calendar years under the default
 * year end, otherwise `FY<n>` for each fiscal year `fiscalYearOf` puts a
 * directive in — the same rule the `FY<n>` time filter uses, so every listed
 * period holds the entries it was listed for (w31-routine/211).
 */
function activeYears(
  directives: DirectiveJson[],
  fiscalYearEnd: FiscalYearEndOption,
): string[] {
  const fye = fiscalYearEndOf(fiscalYearEnd);
  const calendarYear =
    fye.month === END_OF_YEAR.month && fye.day === END_OF_YEAR.day;
  const years = new Set<number>();
  directives.forEach((directive) => {
    years.add(fiscalYearOf(fye, directive.date));
  });
  return [...years]
    .sort((left, right) => right - left)
    .map((year) => (calendarYear ? String(year) : `FY${year}`));
}

/**
 * Extract the ledger's attribute sets (sorted, de-duplicated) — parity for
 * `getLedgerAttributes` and the singular list endpoints (`getLedgerPayees`,
 * `getLedgerAccounts`, `getLedgerTags`, `getLedgerLinks`, `getLedgerYears`,
 * `getLedgerCurrencies`, `getLedgerNarrations`).
 *
 * Fava reads the entries stock keeps (w31-routine/215). A transaction it refuses
 * before booking is not one of them, so it gives nothing; one whose booking
 * fails stays with no postings, so it gives its payee, narration, tags, links
 * and year, but no account or currency.
 */
export function collectAttributes(
  directives: DirectiveJson[],
  fiscalYearEnd: FiscalYearEndOption = "12-31",
): LedgerAttributes {
  const entries = directives.filter(
    (directive) => !isUncategorizedDirective(directive),
  );
  const tags = new Set<string>();
  const links = new Set<string>();
  const accountRanker = new ExponentialDecayRanker(
    Object.keys(collectLedgerAccounts(entries)).sort(),
  );
  const currencyRanker = new ExponentialDecayRanker();
  const payeeRanker = new ExponentialDecayRanker();
  const narrationRanker = new ExponentialDecayRanker();

  entries.forEach((directive) => {
    // The filters' carrier rule, so a note's restored tags and links are
    // listed as well as matched (w31-routine/144).
    directiveStringList(directive, "tags").forEach((tag) => tags.add(tag));
    directiveStringList(directive, "links").forEach((link) => links.add(link));
    if (directive.type !== "transaction") return;
    if (directive.payee) payeeRanker.update(directive.payee, directive.date);
    if (directive.narration) {
      narrationRanker.update(directive.narration, directive.date);
    }
    if (isUnbookedDirective(directive)) return;
    directive.postings.forEach((posting) => {
      accountRanker.update(posting.account, directive.date);
      if (posting.units) {
        currencyRanker.update(posting.units.currency, directive.date);
      }
      if (posting.cost?.currency) {
        currencyRanker.update(posting.cost.currency, directive.date);
      }
    });
  });

  // Python's `sorted()` is case-sensitive/code-point ordered; `localeCompare`
  // is locale-dependent and would reorder values such as `Z` and `a`.
  const sortedStrings = (set: Set<string>): string[] => [...set].sort();

  return {
    accounts: accountRanker.sort(),
    payees: payeeRanker.sort(),
    narrations: narrationRanker.sort(),
    tags: sortedStrings(tags),
    links: sortedStrings(links),
    years: activeYears(entries, fiscalYearEnd),
    currencies: currencyRanker.sort(),
  };
}

/**
 * Accounts appearing in transactions with the given payee (sorted, unique) —
 * parity for `getLedgerPayeeAccounts`. A transaction stock does not book adds
 * none of its accounts (w31-routine/215).
 */
export function accountsForPayee(
  directives: DirectiveJson[],
  payee: string,
): string[] {
  const ranker = new ExponentialDecayRanker(
    collectAttributes(directives).accounts,
  );
  directives.forEach((directive) => {
    if (
      directive.type === "transaction" &&
      directive.payee === payee &&
      !isUnbookedDirective(directive)
    ) {
      directive.postings.forEach((posting) =>
        ranker.update(posting.account, directive.date),
      );
    }
  });
  return ranker.sort();
}

export interface LedgerEvent {
  date: string;
  type: string;
  value: string;
}

/** Extract event directives — parity for `getLedgerEvents`. */
export function collectEvents(directives: DirectiveJson[]): LedgerEvent[] {
  return directives
    .filter(
      (directive): directive is Extract<DirectiveJson, { type: "event" }> =>
        directive.type === "event",
    )
    .map((directive) => ({
      date: directive.date,
      type: directive.event_type,
      value: directive.value,
    }));
}

interface CommodityPricePoint {
  date: string;
  value: string;
}

export interface CommodityPair {
  base: string;
  quote: string;
  prices: CommodityPricePoint[];
}

const PAIR_SEP = "\u0000";
const pairKey = (base: string, quote: string): string =>
  `${base}${PAIR_SEP}${quote}`;

/**
 * Commodity pairs with price history — parity for `getLedgerCommodities`.
 * Faithful reimplementation of fava-slim's `FavaPriceMap.commodity_pairs` +
 * per-pair price lists (`get_all_prices`): each pair's points are its days
 * settled by the shared reciprocal rule (`settlePriceDays`; a day quoted both
 * ways is won by the direction quoted less often up to that day, ties favor
 * the quote from the later currency), so the history lists the rate every
 * valuation uses, in either line order (w31-routine/167). Picks the dominant
 * direction per pair and (for pairs whose base & quote are both operating
 * currencies) also emits the reverse pair. A winning quote keeps its exact
 * source string; the derived direction divides at high precision (see
 * `divideWithPythonDecimalContext`), and a zero quote has no inverse.
 *
 * With a `window`, Fava's filtered `prices()`: the pairs and their settled
 * days still come from every quote, each pair keeps only its points dated in
 * `[begin, end)`, and a pair left with none is omitted.
 */
export function commodityPairsWithPrices(
  directives: DirectiveJson[],
  operatingCurrencies: string[],
  window?: IntervalWindow,
): CommodityPair[] {
  const quotes: PriceQuote[] = [];
  const quoted = new Map<
    string,
    { base: string; quote: string; count: number }
  >();
  directives.forEach((directive) => {
    if (directive.type !== "price") return;
    const base = directive.currency;
    const quote = directive.amount.currency;
    const number = directive.amount.number;
    quotes.push({
      date: directive.date,
      base,
      quote,
      value: new BigNumber(number),
      scale: writtenScale(number),
      text: number,
    });
    const key = pairKey(base, quote);
    const existing = quoted.get(key);
    if (existing) existing.count += 1;
    else quoted.set(key, { base, quote, count: 1 });
  });

  const priceMap = new Map<string, CommodityPricePoint[]>();
  const valueOf = (rate: { value: BigNumber; text?: string }): string =>
    rate.text ?? rate.value.toString();
  for (const { first, second, days } of settlePriceDays(quotes)) {
    const forward: CommodityPricePoint[] = [];
    const reverse: CommodityPricePoint[] = [];
    for (const day of days) {
      if (day.forward !== null) {
        forward.push({ date: day.date, value: valueOf(day.forward) });
      }
      if (day.reverse !== null) {
        reverse.push({ date: day.date, value: valueOf(day.reverse) });
      }
    }
    priceMap.set(pairKey(first, second), forward);
    priceMap.set(pairKey(second, first), reverse);
  }

  // Forward pairs: the direction quoted more often than its inverse. Fava
  // drops both directions of a tie, which left a commodity quoted equally
  // each way without a pair while the ledger still valued it at market
  // (w21/208); a tie keeps the one whose base sorts first.
  const forward: Array<[string, string]> = [];
  quoted.forEach(({ base, quote, count }) => {
    const inverse = quoted.get(pairKey(quote, base))?.count ?? 0;
    if (inverse < count || (inverse === count && base < quote)) {
      forward.push([base, quote]);
    }
  });

  const extra: Array<[string, string]> = [];
  forward.forEach(([base, quote]) => {
    if (
      operatingCurrencies.includes(base) &&
      operatingCurrencies.includes(quote)
    ) {
      extra.push([quote, base]);
    }
  });

  const compareCodePoints = (left: string, right: string): number =>
    left < right ? -1 : left > right ? 1 : 0;
  const ordered = [...forward, ...extra].sort((a, b) =>
    a[0] === b[0]
      ? compareCodePoints(a[1], b[1])
      : compareCodePoints(a[0], b[0]),
  );

  const result: CommodityPair[] = [];
  ordered.forEach(([base, quote]) => {
    const settled = priceMap.get(pairKey(base, quote));
    const prices = window
      ? settled?.filter(({ date }) => window.begin <= date && date < window.end)
      : settled;
    if (prices && prices.length > 0) {
      result.push({ base, quote, prices });
    }
  });
  return result;
}

export interface LedgerDocument {
  date: string;
  account: string;
  /** Repository-relative, resolved against the declaring file (w4/301). */
  path: string;
  tags: string[];
  links: string[];
  meta: Record<string, MetaValueJson>;
}

/** Extract document directives — parity for `getLedgerDocuments`. */
export function collectDocuments(
  directives: DirectiveJson[],
): LedgerDocument[] {
  return directives
    .filter(
      (directive): directive is Extract<DirectiveJson, { type: "document" }> =>
        directive.type === "document",
    )
    .map((directive) => ({
      date: directive.date,
      account: directive.account,
      path: documentFilePath(directive),
      tags: directive.tags ?? [],
      links: directive.links ?? [],
      meta: directive.meta ?? {},
    }));
}
