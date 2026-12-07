import BigNumber from "bignumber.js";
import {
  divideWithPythonDecimalContext,
  roundWithPythonDecimalContext,
} from "@/foundation/rustledger/decimal-context";
import {
  DEFAULT_TOLERANCE_MULTIPLIER,
  impliedDecimals,
  inferPostingTolerances,
  resolvedTolerance,
  type ToleranceDefaults,
} from "@/foundation/rustledger/tolerance-options";

/**
 * Beancount-style transaction balance validation for the bulk-entries write
 * path (w2/m26): a transaction with a non-zero residual is refused unless the
 * caller opts in, and one posting per transaction may omit its amount.
 *
 * Tolerance is Beancount's inference (`infer_tolerances`): a posting number
 * with decimals implies its last digit times the ledger's
 * `tolerance_multiplier` (10.00 → 0.005 at the default 0.5) and a whole
 * number implies none. With `infer_tolerance_from_cost` a cost or priced
 * posting also widens its cost/price currency. A currency's tolerance is the
 * largest implied value, raised to the ledger's `inferred_tolerance_default`
 * for that currency; a currency with none implied takes its own default,
 * else the `*` default, else zero. There is no 0.005 floor, and `10 USD`
 * gives no 0.5 (w21/648). Arithmetic is decimal (`BigNumber` over the
 * decimal strings) — never binary floating point — and rounds where stock's
 * Python `Decimal` does: a total price's per-unit figure, each weight and
 * each running sum hold 28 significant digits, so `3 EUR @@ 100 USD` weighs
 * 99.99999999999999999999999999 USD, as stock balances it (w31-routine/174).
 */

const NO_TOLERANCE_DEFAULTS: ToleranceDefaults = new Map();

export type BalancePosting = {
  account: string;
  units?: { number: string; currency: string } | null;
  /** A per-unit price (`@`): the posting weighs units × price, in its currency. */
  price?: { number: string; currency: string } | null;
  /** A cost spec (`{}`): the posting weighs units × cost, in its currency. */
  cost?: { number: string; currency: string } | null;
  /**
   * A total price (`@@`): stock divides it by the units into a per-unit
   * price, held to 28 significant digits, and the posting weighs units ×
   * that, in its currency.
   */
  totalPrice?: { number: string; currency: string } | null;
};

export type BalanceFailure =
  | {
      kind: "elided-count";
      message: string;
    }
  | {
      kind: "uninterpolatable";
      message: string;
    }
  | {
      kind: "unbalanced";
      message: string;
      /** One `"<amount> <CURRENCY>"` per offending currency. */
      residuals: string[];
    };

/**
 * Format a residual with the precision of the postings that produced it, so
 * `10 USD`/`-5 USD` reads `5 USD` while `10.00 USD`/`-5.00 USD` reads
 * `5.00 USD`. Signed, as both engines print it.
 */
function formatResidual(value: BigNumber, decimals: number): string {
  return value.toFixed(decimals);
}

/** A decimal string as a number; NaN for anything else (never a throw). */
function decimal(number: string): BigNumber {
  // bignumber.js 11 throws on a malformed string where earlier versions
  // returned NaN; either way it is the caller's input, never an outage.
  try {
    return new BigNumber(number);
  } catch {
    return new BigNumber(NaN);
  }
}

export type CheckedTransaction = {
  /** Per-currency residuals before tolerance, for error detail. */
  residuals: { currency: string; amount: BigNumber; decimals: number }[];
};

/** The tolerance options the entry point declares; everything defaults. */
export type ToleranceOptions = {
  /**
   * The effective `tolerance_multiplier` (default 0.5); the caller reads it
   * with `scanToleranceMultiplier`, which leaves rejected values at the
   * default as the engines do.
   */
  multiplier?: BigNumber;
  /**
   * `infer_tolerance_from_cost` as Beancount reads it (default false); the
   * caller reads it with `scanInferToleranceFromCost`.
   */
  fromCost?: boolean;
  /**
   * The postings are checked without the ledger's lots, as a write checks an
   * entry before it reads the ledger (w31-routine/233). Stock books a posting at
   * cost that takes a whole lot at the lot's units, and one that takes
   * several lots as one posting per lot, then infers the tolerance from
   * those (`booked-units.ts`): after `6.0 QAY {465 USD}`, `-6 QAY {}` is
   * booked `-6.0` and widens USD by 0.5 under the option. So a residual those
   * units could cover is not refused here (see {@link lotBookedCurrencies});
   * the parse of the ledger books the sale as stock does, and the post-write
   * gate refuses it there.
   */
  lotsUnseen?: boolean;
};

/**
 * What the units stock books a posting at cost at can do to a currency's
 * tolerance (`infer_tolerances`), unseen while the lots are. Under
 * `infer_tolerance_from_cost` its cost and price currencies widen once per
 * lot the posting takes, so the entry alone sets no bound (`widened`). Its
 * commodity takes the largest share any posting implies, and booked units
 * imply at most a tenth of the multiplier (a lot written to one decimal), or
 * none, which leaves that currency to the defaults (`commodities`).
 */
function lotBookedCurrencies(
  postings: readonly BalancePosting[],
  fromCost: boolean,
): { widened: Set<string>; commodities: Set<string> } {
  const widened = new Set<string>();
  const commodities = new Set<string>();
  for (const { units, cost, price, totalPrice } of postings) {
    if (!cost || !units) continue;
    commodities.add(units.currency);
    if (!fromCost) continue;
    for (const amount of [cost, price, totalPrice])
      if (amount) widened.add(amount.currency);
  }
  return { widened, commodities };
}

/**
 * Validate one transaction's postings. Returns the residuals so the caller
 * can name them in the refusal; throws nothing — failures are values.
 */
export function checkTransactionBalance(
  postings: BalancePosting[],
  toleranceDefaults: ToleranceDefaults = NO_TOLERANCE_DEFAULTS,
  toleranceOptions: ToleranceOptions = {},
):
  | { ok: true; value: CheckedTransaction }
  | { ok: false; value: BalanceFailure } {
  const elided = postings.filter(
    (posting) => posting.units === undefined || posting.units === null,
  );
  if (elided.length > 1) {
    return {
      ok: false,
      value: {
        kind: "elided-count",
        message: `at most one posting may omit its amount, found ${elided.length}`,
      },
    };
  }

  const multiplier =
    toleranceOptions.multiplier ?? DEFAULT_TOLERANCE_MULTIPLIER;
  const fromCost = toleranceOptions.fromCost === true;
  const sums = new Map<string, BigNumber>();
  const decimals = new Map<string, number>();
  const rows: {
    units: { number: string; currency: string };
    cost: { numbers: string[]; currency: string } | null;
    prices: { number: string; currency: string }[];
  }[] = [];
  for (const posting of postings) {
    if (posting.units === undefined || posting.units === null) continue;
    const { number, currency } = posting.units;
    const amount = decimal(number);
    const price = posting.price ? decimal(posting.price.number) : undefined;
    const cost = posting.cost ? decimal(posting.cost.number) : undefined;
    const total = posting.totalPrice
      ? decimal(posting.totalPrice.number)
      : undefined;
    if (
      !amount.isFinite() ||
      (price !== undefined && !price.isFinite()) ||
      (cost !== undefined && !cost.isFinite()) ||
      (total !== undefined && !total.isFinite())
    ) {
      const bad = !amount.isFinite()
        ? posting.units
        : price !== undefined && !price.isFinite()
          ? posting.price!
          : cost !== undefined && !cost.isFinite()
            ? posting.cost!
            : posting.totalPrice!;
      return {
        ok: false,
        value: {
          kind: "unbalanced",
          message: `posting amount "${bad.number} ${bad.currency}" is not a number`,
          residuals: [`${bad.number} ${bad.currency}`],
        },
      };
    }
    const places = impliedDecimals(number);
    // Stock's get_weight precedence (w21/647 did price; w23-routine/163 cost and
    // total): a cost posting weighs units × cost in the cost's currency, a
    // priced posting units × price. Cost wins over a co-present price, as
    // Beancount balances it. A total price is first a per-unit price, as
    // stock's parser divides it (w31-routine/174).
    let weightCurrency = currency;
    let weight = amount;
    let weightPlaces = places;
    if (posting.price && price !== undefined) {
      weightCurrency = posting.price.currency;
      weight = roundWithPythonDecimalContext(amount.times(price));
      weightPlaces = places + impliedDecimals(posting.price.number);
    }
    // Stock's parser gives a total price on zero units a zero price.
    const totalPerUnit =
      total === undefined
        ? undefined
        : amount.isZero()
          ? new BigNumber(0)
          : divideWithPythonDecimalContext(total, amount.abs());
    if (posting.totalPrice && totalPerUnit !== undefined) {
      weightCurrency = posting.totalPrice.currency;
      weight = roundWithPythonDecimalContext(amount.times(totalPerUnit));
      weightPlaces = Math.max(
        impliedDecimals(posting.totalPrice.number),
        weight.decimalPlaces() ?? 0,
      );
    }
    if (posting.cost && cost !== undefined) {
      weightCurrency = posting.cost.currency;
      weight = roundWithPythonDecimalContext(amount.times(cost));
      weightPlaces = places + impliedDecimals(posting.cost.number);
    }
    const before = sums.get(weightCurrency);
    sums.set(
      weightCurrency,
      before === undefined
        ? weight
        : roundWithPythonDecimalContext(before.plus(weight)),
    );
    decimals.set(
      weightCurrency,
      Math.max(decimals.get(weightCurrency) ?? 0, weightPlaces),
    );
    // A total price widens its currency like a per-unit one, by the
    // per-unit price stock's parser made of it (w31-routine/174).
    const prices: { number: string; currency: string }[] = [];
    if (posting.price && price !== undefined)
      prices.push({
        number: posting.price.number,
        currency: posting.price.currency,
      });
    if (posting.totalPrice && totalPerUnit !== undefined)
      prices.push({
        number: totalPerUnit.toFixed(),
        currency: posting.totalPrice.currency,
      });
    rows.push({
      units: { number, currency },
      cost:
        posting.cost && cost !== undefined
          ? { numbers: [posting.cost.number], currency: posting.cost.currency }
          : null,
      prices,
    });
  }
  // Stock's `infer_tolerances` without the declared defaults, which the
  // check below resolves per currency as stock seeds them.
  const inferred = inferPostingTolerances(rows, multiplier, fromCost);

  const residuals: CheckedTransaction["residuals"] = [];
  for (const [currency, sum] of sums) {
    if (!sum.isZero()) {
      residuals.push({
        currency,
        amount: sum,
        decimals: decimals.get(currency) ?? 0,
      });
    }
  }

  if (elided.length === 1) {
    if (residuals.length === 0) {
      return {
        ok: false,
        value: {
          kind: "uninterpolatable",
          message:
            "transaction already balances; an omitted amount needs a non-zero residual to interpolate",
        },
      };
    }
    if (residuals.length > 1) {
      return {
        ok: false,
        value: {
          kind: "uninterpolatable",
          message: `cannot interpolate one omitted amount across multiple currencies (${residuals.map((residual) => residual.currency).join(", ")})`,
        },
      };
    }
    // Exactly one currency is off: the omitted amount is its negation, so the
    // transaction balances by construction. Nothing further to check.
    return { ok: true, value: { residuals: [] } };
  }

  const booked =
    toleranceOptions.lotsUnseen === true
      ? lotBookedCurrencies(postings, fromCost)
      : undefined;
  const offending = residuals.filter(({ currency, amount }) => {
    if (booked?.widened.has(currency)) return false;
    const implied = inferred.get(currency);
    const tolerance = booked?.commodities.has(currency)
      ? BigNumber.max(
          resolvedTolerance(
            currency,
            BigNumber.max(implied ?? 0, multiplier.shiftedBy(-1)),
            toleranceDefaults,
          ),
          resolvedTolerance(currency, undefined, toleranceDefaults),
        )
      : resolvedTolerance(currency, implied, toleranceDefaults);
    return amount.abs().isGreaterThan(tolerance);
  });
  if (offending.length === 0) return { ok: true, value: { residuals: [] } };
  const rendered = offending.map(
    (residual) =>
      `${formatResidual(residual.amount, residual.decimals)} ${residual.currency}`,
  );
  return {
    ok: false,
    value: {
      kind: "unbalanced",
      message: `Transaction does not balance: residual ${rendered.join(", ")}`,
      residuals: rendered,
    },
  };
}
