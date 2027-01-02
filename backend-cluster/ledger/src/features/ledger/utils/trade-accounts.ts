import { rootOf } from "./lot-legs";

/**
 * What the accounts of a trade are for, by the words of their names: as `bea`
 * reads them (`untaken_gains.py`, `uncosted_covers.py`).
 */
const WORDS = {
  cash: /^(?:cash|bank|check|cheq|saving|settle|sweep|money|giro|wallet|paypal|venmo)/iu,
  /** A debt that a sale may pay. */
  debt: /^(?:card|credit|margin|visa|amex|mastercard|loan|mortgage|overdraft)/iu,
  /** What is no money, whatever else its name says. */
  noCash: /^(?:receivable|owed|llc|partner|trust|venture|clearing|suspense)/iu,
  /** What holds a gain that is not realized. */
  holdsGains: /^(?:gain|unreal|deferred|revaluation|valuation|suspense)/iu,
  takesGains:
    /^(?:gain|loss|p&l|pnl|profit|capital|trading|invest|realized|write-?off|impair)/iu,
  booksGains: /^(?:gain|loss|p&l|pnl|profit|realized)/iu,
  /** Income of another kind than the gains of trades. */
  otherIncome:
    /^(?:dividend|interest|coupon|distribution|salary|wage|bonus|payroll|rent|refund|rebate|rsu|espp|vest|employ)/iu,
  interest: /^(?:interest|coupon|discount|accret|amorti[sz])/iu,
  fees: /^(?:fee|commission|brokerage|charge|tax)/iu,
};

/** Where a word of a name starts: `TaxableCash` has two. */
const WORD = /(?<![A-Za-z])(?=[A-Za-z])|(?<=[a-z])(?=[A-Z])/gu;

/** Whether a word of an account's name, below its root, is one of `kind`. */
export function isNamed(account: string, kind: keyof typeof WORDS): boolean {
  const name = account.slice(rootOf(account).length);
  return [...name.matchAll(WORD)].some(({ index }) =>
    WORDS[kind].test(name.slice(index)),
  );
}

/** Whether an account is named as the one that gains are booked to. */
export const isNamedForGains = (account: string): boolean =>
  isNamed(account, "booksGains") &&
  !isNamed(account, "fees") &&
  !isNamed(account, "otherIncome");

/**
 * An option by its name, which says put or call next to a strike or a date.
 * One letter needs more beside it: a share (`C38U`), a coin (`C98`) and an
 * ISIN have one too.
 */
const OPTION = new RegExp(
  [
    String.raw`^(?=[^]*\d)[^]*(?:PUT|CALL)(?![A-Z])`, // AAPL_PUT_20260620_00150000
    String.raw`^(?![A-Z]{2}[A-Z\d]{9}\d$)[^]*\d\d(?:[01]\d[0-3]|[A-Z]{3}\d)\d[PC]\d`, // AAPL260620P00150000
    String.raw`\d[^]*[._'\-][PC][._'\-]?\d\d`, // AAPL-20260620-C160
    String.raw`(?:^|[._'\-])[PC]\d{3,4}(?:$|[._'\-]\d)`, // AAPL_C160
    String.raw`\d\d[PC][._'\-][^]*\d`, // AAPL_150P_0620
    String.raw`\d\D+\d\d+[._'\-]?[PC]$`, // BTC-26JUN26-60000-C
  ].join("|"),
  "u",
);

export const isOption = (commodity: string): boolean => OPTION.test(commodity);
