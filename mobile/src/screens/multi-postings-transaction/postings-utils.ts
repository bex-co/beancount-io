import {
  amountScale,
  formatSignedMoneyWithCurrency,
} from "../../common/number-utils";
import { currencyMinorUnits } from "../../common/currency-util";
import { toAsciiNumerals } from "../../common/ascii-numerals";
import { parseDecimal } from "../../common/decimal-number";
import {
  datesOn,
  isOpenOn,
  type CloseDates,
} from "../../common/account-close-dates";
import type { AccountRoot } from "../../common/account-root";

let _postingIdCounter = 0;
const nextId = () => `posting-${++_postingIdCounter}`;

/**
 * Exact decimal posting amounts.
 *
 * `amountInput` is the raw editable field. `amount` is the validated exact
 * decimal (or null while the field is empty/incomplete/invalid). Arithmetic,
 * remainder, auto-balance and serialization use only `amount` — never
 * parseFloat / cents quantization.
 */
export type Posting = {
  id: string;
  account: string;
  amountInput: string;
  /** Exact decimal string like "1.005", or null if not yet a valid number. */
  amount: string | null;
  isAuto: boolean;
  /**
   * The two amounts typed text such as German `1.250` could mean, while the
   * reader has yet to pick one; `amount` is null until then (w23-routine/384).
   */
  readings?: AmountReadings;
};

export type ValidationError =
  | "unbalanced"
  | "missingAccount"
  | "zeroAmount"
  | "invalidAmount"
  | "ambiguousAmount";

/** A lone group of three read as thousands, and read as decimals. */
export type AmountReadings = { grouped: string; decimal: string };

/**
 * What an amount field's text means: an exact decimal, two amounts the reader
 * has to choose between, or nothing readable (empty text included).
 */
export type AmountReading =
  | { kind: "decimal"; decimal: string }
  | ({ kind: "ambiguous" } & AmountReadings)
  | { kind: "invalid" };

type Scaled = { coeff: bigint; scale: number };

/**
 * An amount's signs as ASCII `-` and `+`, without the direction marks a
 * right-to-left locale's formatting puts around them: the typographic minus
 * (U+2212) such formatting uses (w21/463), and the fullwidth minus and plus
 * (U+FF0D, U+FF0B) of a Japanese statement or a fullwidth input mode
 * (w23-routine/334). Every reader of an amount's sign goes through this, so a
 * sign one of them reads is read by all.
 */
export function asciiAmountSigns(input: string): string {
  return input
    .replace(/[\u200e\u200f\u061c]/g, "")
    .replace(/[\u2212\uff0d]/g, "-")
    .replace(/\uff0b/g, "+");
}

/**
 * An amount's typed text split into its sign and the rest, reading the sign as
 * `parseExactAmount` does (`asciiAmountSigns`). The row's badge and its toggle
 * use this, so what shows negative is what saves negative (w21/232, w21/666).
 */
export function splitAmountSign(input: string): {
  negative: boolean;
  absolute: string;
} {
  const typed = asciiAmountSigns(input).trim();
  const negative = typed.startsWith("-");
  return { negative, absolute: negative ? typed.slice(1) : typed };
}

/**
 * The text a row stores for its digits and sign. A field emptied of digits
 * stores nothing: with a minus kept on, it stored "-", read as an unparsable
 * amount ("Use digits and one decimal point") under a field that looked empty,
 * and blocked Done (w21/728).
 */
export function signedAmountInput(absolute: string, negative: boolean): string {
  if (absolute.trim() === "") return "";
  return negative ? `-${absolute}` : absolute;
}

/**
 * What a row stores for text typed or pasted into its digits field, which
 * shows the row's sign beside it. Text with a sign of its own takes that sign:
 * "-20" pasted into a negative row was put behind the row's minus, read
 * "--20", and blocked Done (w21/791). Unsigned text keeps the row's sign.
 */
export function typedAmountInput(input: string, rowNegative: boolean): string {
  const { negative, absolute } = splitAmountSign(input);
  if (negative) return signedAmountInput(absolute, true);
  if (absolute.startsWith("+")) {
    return signedAmountInput(absolute.slice(1), false);
  }
  // The trimmed text: a pasted " 20" in a negative row was "- 20", which no
  // parser reads (w21/855).
  return signedAmountInput(absolute, rowNegative);
}

/**
 * The sign a row's empty amount field starts with. The first row is the source
 * (the bank or card the money leaves), so digits typed there are an outflow:
 * the decimal pad has no minus key, and a plain 4.50 booked Checking +4.50 and
 * Groceries −4.50, a refund (w21/518). The sign toggle still flips it.
 */
export function emptyRowStartsNegative(index: number): boolean {
  return index === 0;
}

const MAX_AMOUNT_DIGITS = 28;

/**
 * Read typed or pasted amount text. Accepts an optional leading `-`, a single
 * `.` decimal separator, or a single `,` as a decimal separator (`1,25` →
 * `1.25`). Thousands grouping is read with a `.` after the groups
 * (`1,234.56`) or two groups or more (`1,234,567`) (w21/031), the other way
 * round (`1.234,56`, `1.234.567`) or by a space (`1 234,56`) as most languages
 * write it (w21/463).
 *
 * A lone group of three after one mark, behind a whole part of one to three
 * digits that does not start with 0 (`1,250`, `1.250`), is read by the app
 * language as the dashboard reads it (`parseTypedAmount`, w2/120, w5/1473):
 * in a point-decimal language (`commaDecimal` false) the comma groups and the
 * point is the decimal, so a pasted English `1,250` is 1250, where it was
 * booked as 1.250 (w23-routine/384); in a comma-decimal language either could
 * be meant, so both readings come back for the reader to pick. A currency with
 * no minor unit (`minorUnits` 0: JPY, KRW, VND) has no decimals for the group
 * to be: `1,500` and `1.500` are 1500 in every language (w21/697).
 *
 * A leading `.` reads as `0.` (`.5` → `0.5`). The ledger's exponent form
 * works, as the dashboard reads it (`1e3` → `1000`, expanded by
 * `parseDecimal`); a grouping comma beside an exponent stays refused, as
 * there. Rejects partial forms (`-`, `.`) and any other junk — never
 * silently takes a numeric prefix the way parseFloat does.
 */
export function readTypedAmount(
  input: string,
  minorUnits = 2,
  commaDecimal = false,
): AmountReading {
  const invalid: AmountReading = { kind: "invalid" };
  let trimmed = asciiAmountSigns(toAsciiNumerals(input))
    // Grouping by whitespace — a space, no-break or narrow no-break space,
    // or the tab a copied spreadsheet range puts between cells — between
    // digits and a group of three: "1 234,56" (French, Russian, …), as the
    // dashboard's `\s` grouping reads it.
    .replace(/(\d)\s(?=\d{3}(?!\d))/g, "$1")
    // And by an apostrophe (Swiss, Liechtenstein): "1'234.50" (w21/920).
    .replace(/(\d)['\u2019\u02bc](?=\d{3}(?!\d))/g, "$1")
    .trim();
  if (!trimmed) return invalid;
  // The Arabic thousands separator groups three digits and is never a decimal
  // mark: `۱٬۲۳۴` is 1,234, where the ASCII comma it was mapped to read as a
  // decimal comma and saved 1.234 (w21/386). A grouping that is not threes is
  // refused, not guessed — and a comma after it is refused with it: the
  // dashboard reads the comma as its decimal, but w21/386 pinned the refusal
  // for this mixed spelling, so it stays.
  if (trimmed.includes("\u066c")) {
    if (!/^-?\d{1,3}(\u066c\d{3})+(\.\d*)?$/.test(trimmed)) return invalid;
    trimmed = trimmed.replace(/\u066c/g, "");
  }

  // The plain decimal `normalized` denotes, held to the ledger's 28 digits:
  // at 29 the engine errors on the posting, and a longer fraction is cut
  // off, so neither is an amount to accept (w21/997). The exponent form
  // below expands into it first, so it is held to the same limit.
  const finishAmount = (normalized: string): AmountReading => {
    if (!/^-?\d+(\.\d+)?$/.test(normalized)) return invalid;
    const neg = normalized.startsWith("-");
    const body = neg ? normalized.slice(1) : normalized;
    const [wholeRaw, frac = ""] = body.split(".");
    const whole = wholeRaw.replace(/^0+(?=\d)/, "") || "0";
    const digits = whole.replace(/^0+/, "").length + frac.length;
    if (digits > MAX_AMOUNT_DIGITS || frac.length > MAX_AMOUNT_DIGITS) {
      return invalid;
    }
    const value = `${neg ? "-" : ""}${whole}${frac.length ? `.${frac}` : ""}`;
    if (value === "-0" || /^-0\.0+$/.test(value)) {
      return { kind: "decimal", decimal: frac.length ? `0.${frac}` : "0" };
    }
    return { kind: "decimal", decimal: value };
  };

  // The ledger's exponent form (`1e3`, `1.5e-2`): expanded to plain digits
  // by `parseDecimal`, as the dashboard expands it. A comma or grouping
  // mark left beside the exponent is not a plain decimal and stays refused.
  // Where a currency has no decimals, one yen is `1`: `1000e-3` expands to
  // `1.000`, which this reader takes for a thousand (#410).
  if (/[eE]/.test(trimmed)) {
    const expanded = parseDecimal(trimmed);
    if (expanded === null) return invalid;
    return finishAmount(
      minorUnits === 0 ? expanded.replace(/\.0+$/, "") : expanded,
    );
  }

  // A decimal mark with no digits after it is the amount so far, mid-typing, and
  // Beancount reads "123." as 123: not an error to show under every keystroke
  // (w21/996). "1,234," stays a guess we don't make: its comma may still grow
  // the next group.
  let normalized = trimmed.replace(/^(-?\d+)[.,]$/, "$1");
  // The same mark after a grouped whole — "1,234." while "1,234.56" is typed,
  // "1.234," (German) while "1.234,56" is — is that whole so far, as the
  // dashboard reads both and bea's grammar reads "1,234." as 1234. Only the
  // decimal mark of that spelling settles it: a trailing point after point
  // groups ("1.234.") is no spelling and stays refused below. Ungrouping
  // here, before the lone group of three is read, keeps "1.234," settled as
  // the whole in every language, as the dashboard's reading settles it.
  if (
    /^-?\d{1,3}(,\d{3})+\.$/.test(normalized) ||
    /^-?\d{1,2}(,\d{2})+,\d{3}\.$/.test(normalized)
  ) {
    normalized = normalized.slice(0, -1).replace(/,/g, "");
  } else if (/^-?\d{1,3}(\.\d{3})+,$/.test(normalized)) {
    normalized = normalized.slice(0, -1).replace(/\./g, "");
  }
  // One group of thousands in a currency with no decimals: "1.500" yen is
  // 1500. Never after a lone zero, which no thousands group follows: "0.500"
  // read as 500, a thousand times what was typed (w21/794). A stray zero
  // before a nonzero group is not a lone one: "01,500" is 1500 like "1,500",
  // not 1.5.
  if (
    minorUnits === 0 &&
    /^-?\d{1,3}[.,]\d{3}$/.test(normalized) &&
    !/^-?0+[.,]\d{3}$/.test(normalized)
  ) {
    normalized = normalized.replace(/[.,]/, "");
  }
  // The lone group of three, the one shape the language decides. A lead of 0
  // ("0,500", "01,500") is no thousands, so it is read as decimals below.
  const lone = /^(-?)([1-9]\d{0,2})([.,])(\d{3})$/.exec(normalized);
  if (lone) {
    const [, sign, whole, mark, group] = lone;
    const grouped = `${sign}${whole}${group}`;
    const decimal = `${sign}${whole}.${group}`;
    if (commaDecimal) return { kind: "ambiguous", grouped, decimal };
    return { kind: "decimal", decimal: mark === "," ? grouped : decimal };
  }
  // A point as the grouping mark, where a comma decimal follows or there are
  // two groups or more: "1.234,56" (German, Spanish, …) and "1.234.567".
  if (
    /^-?\d{1,3}(\.\d{3})+,\d+$/.test(normalized) ||
    /^-?\d{1,3}(\.\d{3}){2,}$/.test(normalized)
  ) {
    normalized = normalized.replace(/\./g, "").replace(",", ".");
  }
  // Indian grouping, a group of three then twos: "1,23,456.78". At least one
  // pair of digits, which no lone group has.
  if (/^-?\d{1,2}(,\d{2})+,\d{3}(\.\d+)?$/.test(normalized)) {
    normalized = normalized.replace(/,/g, "");
  } else if (
    /^-?\d{1,3}(,\d{3})+\.\d+$/.test(normalized) ||
    /^-?\d{1,3}(,\d{3}){2,}$/.test(normalized)
  ) {
    normalized = normalized.replace(/,/g, "");
  } else if (/^-?\d*,\d+$/.test(normalized)) {
    normalized = normalized.replace(",", ".");
  } else if (normalized.includes(",")) {
    return invalid;
  }

  // The decimal pad lets "." come first: ".5" is 0.5 (w21/075), and so ",5",
  // where the pad's separator is a comma (w21/792).
  normalized = normalized.replace(/^(-?)\./, "$10.");
  return finishAmount(normalized);
}

/**
 * The exact decimal typed text denotes (`readTypedAmount`), or null when it
 * is unreadable or, in a comma-decimal language, waits for the reader to pick
 * one of two readings. Without a language it reads as English does, which is
 * also how the ledger's own notation (`1.250`, `-1250.00`) reads back.
 */
export function parseExactAmount(
  input: string,
  minorUnits = 2,
  commaDecimal = false,
): string | null {
  const reading = readTypedAmount(input, minorUnits, commaDecimal);
  return reading.kind === "decimal" ? reading.decimal : null;
}

/** A ledger decimal as the app language writes it: `1.250` is `1,250` in German. */
export function writtenAmount(decimal: string, commaDecimal: boolean): string {
  return commaDecimal ? decimal.replace(".", ",") : decimal;
}

/**
 * What a field says is booked when its text is a lone group of three that
 * could be read two ways (`1,250`, `1.250`) and the booked amount is not
 * written as typed: "Recorded as 1250", as the dashboard says it (w2/120).
 * Unsigned, like the field beside its sign. Null for every other text, whose
 * reading the language does not decide.
 */
export function recordedAmountNote(
  typed: string,
  amount: string | null,
  minorUnits: number,
  commaDecimal: boolean,
): string | null {
  if (amount === null) return null;
  if (readTypedAmount(typed, minorUnits, true).kind !== "ambiguous") {
    return null;
  }
  const shown = writtenAmount(amount.replace(/^-/, ""), commaDecimal);
  const text = splitAmountSign(typed).absolute.replace(/^\+/, "");
  return shown === text ? null : shown;
}

function toScaled(amount: string): Scaled {
  const neg = amount.startsWith("-");
  const body = neg ? amount.slice(1) : amount;
  const [whole, frac = ""] = body.split(".");
  return {
    coeff: BigInt(`${neg ? "-" : ""}${whole}${frac}` || "0"),
    scale: frac.length,
  };
}

function fromScaled(coeff: bigint, scale: number): string {
  if (coeff === 0n) {
    return scale > 0 ? `0.${"0".repeat(scale)}` : "0";
  }
  const neg = coeff < 0n;
  let digits = (neg ? -coeff : coeff).toString();
  if (scale === 0) return `${neg ? "-" : ""}${digits}`;
  while (digits.length <= scale) digits = `0${digits}`;
  const split = digits.length - scale;
  return `${neg ? "-" : ""}${digits.slice(0, split)}.${digits.slice(split)}`;
}

/** The exact sum of two plain decimal strings, at the wider scale. */
export function addExact(a: string, b: string): string {
  const A = toScaled(a);
  const B = toScaled(b);
  const scale = Math.max(A.scale, B.scale);
  const ca = A.coeff * 10n ** BigInt(scale - A.scale);
  const cb = B.coeff * 10n ** BigInt(scale - B.scale);
  return fromScaled(ca + cb, scale);
}

function negateExact(a: string): string {
  if (a === "0" || /^0\.0+$/.test(a)) return a;
  return a.startsWith("-") ? a.slice(1) : `-${a}`;
}

export function isZeroExact(a: string | null): boolean {
  if (a === null) return true;
  return a === "0" || /^0\.0+$/.test(a) || /^-0(\.0+)?$/.test(a);
}

/**
 * Format an exact amount for the amount field / auto-fill display and the
 * entry payload, padded to the currency's minor unit (`minorUnits`: 2 for USD,
 * 0 for JPY, 3 for KWD) but never truncating a longer exact value (1.005 stays
 * 1.005). Padded to two for every currency, a typed 1500 JPY was written to
 * the ledger as "1500.00 JPY" (w21/231).
 */
export function formatExactAmount(amount: string, minorUnits = 2): string {
  if (isZeroExact(amount)) {
    const scale = amount.includes(".")
      ? amount.split(".")[1].length
      : minorUnits;
    return scale > 0 ? `0.${"0".repeat(scale)}` : "0";
  }
  const neg = amount.startsWith("-");
  const body = neg ? amount.slice(1) : amount;
  const [whole, frac = ""] = body.split(".");
  const padded =
    frac.length >= minorUnits ? frac : frac.padEnd(minorUnits, "0");
  return `${neg ? "-" : ""}${whole}${padded ? `.${padded}` : ""}`;
}

function amountOrZero(amount: string | null): string {
  return amount === null || isZeroExact(amount) ? "0" : amount;
}

/**
 * Balance the other rows on the last one while it is automatic. Its text is
 * written as the app language writes amounts: in German the ledger's `1.250`
 * read as one thousand two hundred fifty beside a booked 1,25 (w23-routine/384).
 */
function applyAutoFill(
  postings: Posting[],
  minorUnits = 2,
  commaDecimal = false,
): Posting[] {
  const lastIdx = postings.length - 1;
  if (lastIdx < 1) return postings;
  const last = postings[lastIdx];
  if (!last.isAuto) return postings;

  let sumOfOthers = "0";
  for (const p of postings.slice(0, lastIdx)) {
    sumOfOthers = addExact(sumOfOthers, amountOrZero(p.amount));
  }
  const autoAmount = isZeroExact(sumOfOthers)
    ? formatExactAmount("0", minorUnits)
    : formatExactAmount(negateExact(sumOfOthers), minorUnits);
  const parsed = parseExactAmount(autoAmount);

  // A zero auto leg shows no text, so the "0.00" placeholder does: shown as
  // text, a tap placed the caret after it and "12.50" became "0.0012.50"
  // (w21/321).
  const shown = isZeroExact(sumOfOthers)
    ? ""
    : writtenAmount(autoAmount, commaDecimal);
  return postings.map((p, i) =>
    i === lastIdx ? withAmount(p, shown, parsed) : p,
  );
}

/** A posting holding `amountInput` and the amount it was read as, or the two readings still to pick from. */
function withAmount(
  posting: Posting,
  amountInput: string,
  amount: string | null,
  readings?: AmountReadings,
): Posting {
  const next: Posting = { ...posting, amountInput, amount };
  if (readings) next.readings = readings;
  else delete next.readings;
  return next;
}

export function makePosting(partial?: Partial<Posting>): Posting {
  // An amount the user types starts empty, so the "0.00" placeholder shows
  // and the first digit starts the value. Seeded as text, "0.00" was typed
  // onto: an iOS tap leaves the caret after it with nothing selected, and
  // "12.50" became "0.0012.50" (w21/159). The auto leg is empty while it is
  // zero for the same reason (w21/321): it carries a computed zero amount but
  // no text to type onto.
  const amountInput = partial?.amountInput ?? "";
  const amount =
    partial && "amount" in partial
      ? (partial.amount ?? null)
      : partial?.isAuto
        ? "0.00"
        : parseExactAmount(amountInput);
  return {
    id: nextId(),
    account: partial?.account ?? "",
    amountInput,
    amount,
    isAuto: partial?.isAuto ?? false,
    ...(partial?.id ? { id: partial.id } : {}),
  };
}

export function createInitialPostings(
  firstAsset: string,
  firstExpense: string,
  minorUnits = 2,
): Posting[] {
  return applyAutoFill(
    [
      makePosting({ account: firstAsset, isAuto: false }),
      makePosting({ account: firstExpense, isAuto: true }),
    ],
    minorUnits,
  );
}

/**
 * Seed the two legs of a scanned receipt.
 *
 * The receipt parser labels `sourceAccount` as "where money comes FROM" (the
 * payment method) and `targetAccount` as the expense, which is the same shape
 * `createInitialPostings` produces. Putting the negative amount on the source
 * leg lets `applyAutoFill` derive the expense leg, so the form opens balanced.
 *
 * `amountInput` is the raw total as a string (it arrives as a route param),
 * in the ledger's notation whatever the app language. Both legs are written
 * in the app language's (`commaDecimal`).
 */
export function createPrefilledPostings(
  sourceAccount: string,
  targetAccount: string,
  amountInput: string,
  minorUnits = 2,
  commaDecimal = false,
): Posting[] {
  const parsed = parseExactAmount(amountInput, minorUnits);
  // A total that is zero or unreadable seeds nothing: an empty field shows the
  // placeholder and the first digit starts the value, where a seeded "0.00"
  // was typed onto (w21/321).
  const hasTotal = parsed !== null && !isZeroExact(parsed);
  const paidAmount = hasTotal
    ? parseExactAmount(formatExactAmount(negateExact(parsed), minorUnits))
    : null;
  const paidInput = hasTotal
    ? writtenAmount(
        formatExactAmount(paidAmount ?? "0", minorUnits),
        commaDecimal,
      )
    : "";
  return applyAutoFill(
    [
      makePosting({
        account: sourceAccount,
        amount: paidAmount,
        amountInput: paidInput,
        isAuto: false,
      }),
      makePosting({ account: targetAccount, isAuto: true }),
    ],
    minorUnits,
    commaDecimal,
  );
}

/**
 * Spoken identity of one posting's amount field.
 *
 * The field shows only the magnitude — the sign lives in a separate toggle
 * button — so a screen reader landing on the input would otherwise hear neither
 * which account it belongs to nor whether the amount is a debit or a credit.
 * The label names the account (or the row's position, for a posting whose
 * account is not picked yet) and the value speaks the signed amount with its
 * currency.
 *
 * Pure so it can be unit-tested: `t` is injected rather than hooked.
 */
export function postingAmountAccessibility({
  account,
  amountInput,
  index,
  currency,
  t,
}: {
  account: string;
  amountInput: string;
  index: number;
  currency: string;
  t: (key: string, params?: Record<string, unknown>) => string;
}): { label: string; value: string } {
  const isNegative = amountInput.trim().startsWith("-");
  const magnitude =
    (isNegative ? amountInput.trim().slice(1) : amountInput.trim()) || "0.00";
  return {
    // A 1-based position, because "Posting 0" reads as a bug to anyone hearing it.
    label: t("postingAmountLabel", {
      account: account || t("postingNumber", { number: index + 1 }),
    }),
    value: `${isNegative ? "-" : ""}${magnitude} ${currency}`,
  };
}

/**
 * Whether a posting row carries the automatic-balance switch, and whether that
 * switch reads as on.
 *
 * The two questions are deliberately separate. Only the final row can balance
 * the rest, so only it gets a switch — but it keeps that switch whether or not
 * it is currently automatic. Gating the *mount* on `isAuto` is what made the
 * control disappear the first time it was turned off (editing the last amount
 * clears `isAuto` too), leaving `toggleLastPostingAuto`'s enable direction with
 * nothing to call it.
 */
export function lastPostingAutoToggle({
  isLast,
  isAuto,
}: {
  isLast: boolean;
  isAuto: boolean;
}): { rendered: boolean; selected: boolean } {
  return { rendered: isLast, selected: isLast && isAuto };
}

/** Sum of exact posting amounts; "0" when balanced. */
export function remainder(postings: Posting[]): string {
  return postings.reduce(
    (sum, p) => addExact(sum, amountOrZero(p.amount)),
    "0",
  );
}

export function updatePostingAccount(
  postings: Posting[],
  index: number,
  account: string,
): Posting[] {
  return postings.map((p, i) => (i === index ? { ...p, account } : p));
}

export function updatePostingAmount(
  postings: Posting[],
  index: number,
  input: string,
  minorUnits = 2,
  commaDecimal = false,
): Posting[] {
  // Stored without the spaces a pasted amount carries: the row reads the sign
  // off the text itself (w21/232).
  const text = input.trim();
  const reading = readTypedAmount(text, minorUnits, commaDecimal);
  const isLast = index === postings.length - 1;
  const updated = postings.map((p, i) => {
    if (i !== index) return p;
    const isAuto = isLast ? false : p.isAuto;
    if (reading.kind !== "ambiguous") {
      const amount = reading.kind === "decimal" ? reading.decimal : null;
      return { ...withAmount(p, text, amount), isAuto };
    }
    // Waits for the reader's pick, unless only the sign changed.
    const { grouped, decimal } = reading;
    const kept = keptReading(p, text, reading, minorUnits, commaDecimal);
    return {
      ...withAmount(
        p,
        text,
        kept,
        kept === null ? { grouped, decimal } : undefined,
      ),
      isAuto,
    };
  });
  return applyAutoFill(updated, minorUnits, commaDecimal);
}

/**
 * The reading picked for a row's text, kept when only its sign changes: the
 * sign toggle rewrites the text, and a German `1.250` picked as 1250 was asked
 * about again on each toggle. Null when there is no pick to keep.
 */
function keptReading(
  prior: Posting,
  text: string,
  reading: AmountReadings,
  minorUnits: number,
  commaDecimal: boolean,
): string | null {
  if (prior.amount === null || prior.readings) return null;
  const unsigned = (value: string) => splitAmountSign(value).absolute;
  if (unsigned(prior.amountInput) !== unsigned(text)) return null;
  const before = readTypedAmount(prior.amountInput, minorUnits, commaDecimal);
  if (before.kind !== "ambiguous") return null;
  return unsigned(prior.amount) === unsigned(before.grouped)
    ? reading.grouped
    : reading.decimal;
}

/**
 * Book the reading the reader picked for row `index`'s text: `decimal` is one
 * of its `readings`. The text stays as typed.
 */
export function choosePostingReading(
  postings: Posting[],
  index: number,
  decimal: string,
  minorUnits = 2,
  commaDecimal = false,
): Posting[] {
  const updated = postings.map((p, i) =>
    i === index ? withAmount(p, p.amountInput, decimal) : p,
  );
  return applyAutoFill(updated, minorUnits, commaDecimal);
}

/**
 * An auto leg the user now types into. A computed amount is kept as the
 * starting value; a zero one starts empty, like a new leg, rather than as a
 * "0.00" the next digits would be typed onto (w21/159).
 */
function asTyped(posting: Posting): Posting {
  return isZeroExact(posting.amount)
    ? { ...posting, isAuto: false, amountInput: "", amount: null }
    : { ...posting, isAuto: false };
}

export function toggleLastPostingAuto(
  postings: Posting[],
  minorUnits = 2,
  commaDecimal = false,
): Posting[] {
  const lastIdx = postings.length - 1;
  const updated = postings.map((p, i) =>
    i !== lastIdx ? p : p.isAuto ? asTyped(p) : { ...p, isAuto: true },
  );
  return applyAutoFill(updated, minorUnits, commaDecimal);
}

export function addPosting(
  postings: Posting[],
  minorUnits = 2,
  commaDecimal = false,
): Posting[] {
  const withNoAuto = postings.map((p, i) =>
    i === postings.length - 1 ? asTyped(p) : p,
  );
  return applyAutoFill(
    [...withNoAuto, makePosting({ isAuto: true })],
    minorUnits,
    commaDecimal,
  );
}

export function removePosting(
  postings: Posting[],
  index: number,
  minorUnits = 2,
  commaDecimal = false,
): Posting[] {
  if (postings.length <= 2) return postings;
  const newPostings = postings.filter((_, i) => i !== index);
  if (index >= newPostings.length) {
    // The row that is now last balances the others only if it holds nothing of
    // the user's: a typed amount stays, and the form shows the remainder as
    // unbalanced, instead of being overwritten without a word (w21/462). So
    // does one still waiting for its reading to be picked.
    const last = newPostings[newPostings.length - 1]!;
    const typed =
      last.readings !== undefined ||
      (last.amountInput.trim() !== "" && !isZeroExact(last.amount));
    const withAuto = typed
      ? newPostings
      : newPostings.map((p, i) =>
          i === newPostings.length - 1 ? { ...p, isAuto: true } : p,
        );
    return applyAutoFill(withAuto, minorUnits, commaDecimal);
  }
  return applyAutoFill(newPostings, minorUnits, commaDecimal);
}

export function validatePostings(postings: Posting[]): ValidationError | null {
  for (const posting of postings) {
    if (!posting.account) return "missingAccount";
    const trimmed = posting.amountInput.trim();
    if (trimmed && posting.amount === null) {
      return posting.readings ? "ambiguousAmount" : "invalidAmount";
    }
    if (isZeroExact(posting.amount)) return "zeroAmount";
  }
  if (!isZeroExact(remainder(postings))) return "unbalanced";
  return null;
}

/** Why a posting's account takes no entry on the form's date, and the day that decides it. */
export type PostingDateProblem = {
  kind: "closed" | "opensLater";
  /** The account's close date, or its open date (YYYY-MM-DD). */
  on: string;
};

/**
 * Each posting's account checked against the entry's date, as Add Budget
 * checks its account (w21/877, w21/948): closed before the date, or opened
 * after it. The picker lists only accounts open on the date it was opened
 * with, but a date changed after the pick kept a closed account with no word,
 * and Done sent an entry the server refused (w23-routine/430). An entry dated
 * on the close day still fits (`isOpenOn`); an account whose dates are not
 * known, or an empty row, is not flagged.
 */
export function postingDateProblems(
  postings: readonly Pick<Posting, "account">[],
  date: string,
  closeDates: CloseDates,
): (PostingDateProblem | null)[] {
  return postings.map(({ account }) => {
    if (!account || isOpenOn(account, date, closeDates)) return null;
    const { openedAt, closedAt } = datesOn(account, date, closeDates);
    if (openedAt !== undefined && date < openedAt) {
      return { kind: "opensLater", on: openedAt };
    }
    return closedAt === undefined ? null : { kind: "closed", on: closedAt };
  });
}

export function buildEntryInput(
  postings: Posting[],
  opts: {
    date: string;
    payee: string;
    narration: string;
    currency: string;
  },
) {
  return {
    date: opts.date,
    flag: "*",
    narration: opts.narration,
    payee: opts.payee,
    type: "Transaction",
    meta: {},
    postings: postings.map((posting) => ({
      account: posting.account,
      amount: `${formatExactAmount(
        posting.amount ?? "0",
        currencyMinorUnits(opts.currency),
      )} ${opts.currency}`,
    })),
  };
}

/**
 * Typed text the parser could not read as an amount. Such a posting adds
 * nothing to the remainder, which then read as a green, balanced zero
 * (w21/031); the form shows it as an error instead.
 */
export function hasUnparsedAmount(posting: Posting): boolean {
  return (
    posting.amountInput.trim() !== "" &&
    posting.amount === null &&
    !posting.readings
  );
}

/**
 * Typed text that holds no amount yet: unreadable, or two readings the reader
 * has yet to pick from. Either adds nothing to the remainder, so the remainder
 * is no verdict.
 */
export function hasUnsettledAmount(posting: Posting): boolean {
  return hasUnparsedAmount(posting) || posting.readings !== undefined;
}

export function hasNonZeroAmount(posting: Posting): boolean {
  return !isZeroExact(posting.amount);
}

/**
 * The Remainder row's label, at the remainder's own scale: 10.004 against -10
 * leaves "+$0.004". Rounded to cents it read "+$0.00" in red while Done
 * refused the entry as unbalanced (w21/075).
 */
export function formatRemainderAmount(rem: string, currency: string): string {
  const exact = formatExactAmount(rem, currencyMinorUnits(currency));
  return formatSignedMoneyWithCurrency(
    Number(exact),
    currency,
    true,
    amountScale(exact),
  );
}

/** The first two rows of a new entry; an empty string is a row left to pick. */
export type OpeningAccounts = { source: string; target: string };

/** What an entry is paid from by default, in that order. */
const SOURCE_ROOTS: readonly AccountRoot[] = [
  "assets",
  "liabilities",
  "income",
];

/**
 * The accounts a new entry opens with, by the ledger's recent-use ranking: the
 * first open asset (else a card, else income) as the source, and the first open
 * expense, else another open asset, as the target. The ranking still lists a
 * heavily used account just closed first, and the form opened on it only for
 * Done to be refused (w21/103). With nothing open the whole ranking stands.
 *
 * A side with no account of its kind stays empty and reads "Select account".
 * Never the other side's account: with no open expense the source filled both
 * rows, and an amount and Done saved an entry that moved nothing
 * (w23-routine/519).
 *
 * `given` are accounts already settled, a receipt's or a picked one: they stay,
 * and only the empty side is filled. A receipt read as one account twice keeps
 * it on the side its root calls for.
 */
export function defaultPostingAccounts(
  accounts: readonly string[],
  {
    rootOf,
    isOpen,
    takesCurrency,
  }: {
    rootOf: (account: string) => AccountRoot | null;
    isOpen: (account: string) => boolean;
    /** Whether the account's `open` allows the entry's currency. */
    takesCurrency: (account: string) => boolean;
  },
  given: OpeningAccounts = { source: "", target: "" },
): OpeningAccounts {
  const open = accounts.filter(isOpen);
  const usable = open.length > 0 ? open : accounts;
  const under = (root: AccountRoot, except: string) =>
    usable.filter((account) => account !== except && rootOf(account) === root);

  const twice = given.source !== "" && given.source === given.target;
  const spent = twice && rootOf(given.source) === "expenses";
  const target = twice && !spent ? "" : given.target;
  const sources = SOURCE_ROOTS.map((root) => under(root, target));
  const paying = sources.find((found) => found.length > 0) ?? [];
  const source =
    (spent ? "" : given.source) ||
    (paying.find(takesCurrency) ?? paying[0] ?? "");
  return {
    source,
    target:
      target ||
      (under("expenses", source)[0] ??
        under("assets", source).find(takesCurrency) ??
        ""),
  };
}

/**
 * The form once its opening accounts are known. What the user did before that
 * stays, on a slow read or after opening the ledger's first account from the
 * picker: a picked account is never replaced and a typed amount is kept
 * (w23-routine/519). Only empty rows are filled, and never with an account
 * another row holds. `opened` is the untouched form, whose amount a receipt
 * supplies.
 */
export function fillOpeningPostings(
  current: readonly Posting[],
  opened: readonly Posting[],
  { source, target }: OpeningAccounts,
  minorUnits = 2,
  commaDecimal = false,
): Posting[] {
  const typed = current.some((posting) => posting.amountInput.trim() !== "");
  const filled = current.map((posting, i) => {
    const offered = [source, target][i] ?? "";
    const taken = current.some((other) => other.account === offered);
    const account = posting.account || (taken ? "" : offered);
    return i === 0 && !typed
      ? { ...opened[0]!, id: posting.id, account }
      : { ...posting, account };
  });
  return applyAutoFill(filled, minorUnits, commaDecimal);
}

/** What a posting says, as the draft keeps it. */
type PostingShape = Pick<Posting, "account" | "amountInput">;

/**
 * Whether two posting lists say the same thing: their accounts and typed
 * amounts, ignoring ids.
 */
function samePostings(
  a: readonly PostingShape[],
  b: readonly PostingShape[],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (posting, i) =>
        posting.account === b[i].account &&
        posting.amountInput === b[i].amountInput,
    )
  );
}

/**
 * Whether a fresh seed should replace the form's postings. The first seed
 * came from last session's persisted ranking, which can name an account since
 * removed; the network's arrives later (w21/110). Replace only postings the
 * user has not touched, and only when the seed changed.
 */
export function shouldReseed(
  current: readonly PostingShape[],
  lastSeed: readonly PostingShape[],
  nextSeed: readonly PostingShape[],
): boolean {
  return samePostings(current, lastSeed) && !samePostings(nextSeed, lastSeed);
}

/**
 * The root a new account created from posting `index`'s picker should start
 * under. Every row of New Transaction is a `posting` picker, which suggested
 * `Assets:` even on the expense row, so one tap on Done booked "groceries" to
 * `Assets:Groceries` (w21/259). A debit (positive amount) is where money went:
 * Expenses. A credit is where it came from: Assets. A row with no amount yet
 * follows its place: the first row is the source, the others the destination.
 */
export function createRootForPosting(
  postings: readonly Posting[],
  index: number,
): "Assets" | "Expenses" {
  const amount = postings[index]?.amount;
  if (amount != null && !isZeroExact(amount)) {
    return amount.startsWith("-") ? "Assets" : "Expenses";
  }
  return index === 0 ? "Assets" : "Expenses";
}
