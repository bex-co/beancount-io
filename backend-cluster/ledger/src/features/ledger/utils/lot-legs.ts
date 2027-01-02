import BigNumber from "bignumber.js";
import type { DirectiveJson, PostingJson } from "@rustledger/wasm";
import { bookedCostPerUnit } from "@/foundation/rustledger";

/** What the checks of the lots an entry names share (`unnamed-lots.ts`). */

export type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

/** A posting with its units read. */
export interface Leg {
  posting: PostingJson;
  account: string;
  units: BigNumber;
  currency: string;
  /** Its price as text, `120 USD`. */
  price: string | undefined;
}

export interface Amount {
  number: BigNumber;
  currency: string;
}

/** The decimals of each currency's money: 2 for USD, none for JPY. */
const MONEY_PLACES = new Map(
  Intl.supportedValuesOf("currency").map((currency) => {
    const format = new Intl.NumberFormat("en", { style: "currency", currency });
    return [currency, format.resolvedOptions().maximumFractionDigits!];
  }),
);

/** The decimals of `currency`, undefined where it is no money. */
export const moneyPlacesOf = (currency: string) => MONEY_PLACES.get(currency);

/** The most decimals that an amount is taken to be typed with; a quotient has more. */
export const MOST_TYPED = 8;

export const sumOf = (numbers: readonly BigNumber[]): BigNumber =>
  numbers.reduce((sum, number) => sum.plus(number), new BigNumber(0));

export const rootOf = (account: string) => account.split(":", 1)[0]!;

export const legsOf = (entry: Transaction): Leg[] =>
  entry.postings.flatMap((posting) => {
    const { account, units, price } = posting;
    if (!units?.number || !units.currency) return [];
    return {
      posting,
      account,
      units: new BigNumber(units.number),
      currency: units.currency,
      price:
        price?.number && price.currency
          ? `${price.number} ${price.currency}`
          : undefined,
    };
  });

/** What a posting is worth at its price, and with none what its units are. */
export function worthOf({ posting, units, currency }: Leg): Amount {
  const { price } = posting;
  return price?.number && price.currency
    ? { number: units.times(price.number), currency: price.currency }
    : { number: units, currency };
}

/** What a posting weighs, as Beancount balances it. */
export function weightOf(leg: Leg): Amount {
  const cost = bookedCostPerUnit(leg.posting);
  return cost
    ? { number: leg.units.times(cost.number), currency: cost.currency }
    : worthOf(leg);
}

/**
 * Whether a posting is held at a cost in its own currency, which is no lot but
 * a slip (`self-prices.ts`).
 */
export const isAtOwnCost = ({ posting, currency }: Leg): boolean =>
  posting.cost?.currency === currency;

/** What postings that weigh `weights` leave for one more, in each currency. */
export const leftBy = (weights: readonly Amount[]): Amount[] =>
  [...Map.groupBy(weights, ({ currency }) => currency)].map(
    ([currency, alike]) => ({
      number: sumOf(alike.map(({ number }) => number)).negated(),
      currency,
    }),
  );

/** A posting as Beancount text, in one line. */
export const textOf = (
  { account, units, currency, price }: Omit<Leg, "posting">,
  cost?: string,
): string =>
  [
    account,
    units.toFixed(),
    currency,
    ...(cost === undefined ? [] : [`{${cost}}`]),
    ...(price === undefined ? [] : [`@ ${price}`]),
  ].join(" ");

/** At most this many postings are spelled out in one error. */
const FORMS_LISTED = 4;

export function listed(forms: readonly string[]): string {
  const shown = forms.slice(0, FORMS_LISTED).map((form) => `\`${form}\``);
  const more = forms.length - shown.length;
  if (more > 0) shown.push(`${more} more like them, one for each lot`);
  const last = shown.pop()!;
  return shown.length > 0 ? `${shown.join(", ")} and ${last}` : last;
}
