import { z } from "zod";
import { parseDecimalNumber } from "./decimal-number";

/** What an amount field's text means for the ledger. */
export type TypedAmount =
  | { kind: "empty" }
  | { kind: "decimal"; decimal: string }
  /** `4,500` in a comma-decimal language: a thousands group, or a decimal. */
  | { kind: "ambiguous"; grouped: string; decimal: string }
  | { kind: "invalid" };

/** A posting expression can ask about one number at a time. */
export type AnnotatedAmount =
  | { kind: "annotation"; notation: string }
  | (Extract<TypedAmount, { kind: "ambiguous" }> & {
      token: string;
      choose: (reading: string) => AnnotatedAmount | null;
    });

/**
 * The code point of each script's digit zero, ten digits apiece: the
 * keyboards mobile reads (`ascii-numerals.ts`), so an amount typed or pasted
 * on any of them is the same number in both apps.
 */
const DIGIT_ZEROS = [
  0x0660, // Arabic-Indic
  0x06f0, // Extended Arabic-Indic (Persian)
  0x07c0, // N'Ko
  0x0966, // Devanagari
  0x09e6, // Bengali
  0x0a66, // Gurmukhi
  0x0ae6, // Gujarati
  0x0b66, // Oriya
  0x0be6, // Tamil
  0x0c66, // Telugu
  0x0ce6, // Kannada
  0x0d66, // Malayalam
  0x0e50, // Thai
  0x0ed0, // Lao
  0x0f20, // Tibetan
  0x1040, // Myanmar
  0x17e0, // Khmer
  0x1810, // Mongolian
  0xff10, // Fullwidth
] as const;
const OTHER_KEYBOARD_DIGIT = new RegExp(
  `[${DIGIT_ZEROS.map((zero) => `${String.fromCodePoint(zero)}-${String.fromCodePoint(zero + 9)}`).join("")}]`,
  "g",
);

/** Whether `language` writes its decimals with a comma (de, fr, es, …). */
export function isCommaDecimalLanguage(language: string): boolean {
  try {
    return (
      new Intl.NumberFormat(language)
        .formatToParts(1.5)
        .find((part) => part.type === "decimal")?.value === ","
    );
  } catch {
    return false;
  }
}

/** `1.234.567` without its group separators, or null when not grouped so. */
function ungroup(whole: string, separator: string): string | null {
  const [first = "", ...rest] = whole.split(separator);
  if (/^\d{1,3}$/.test(first) && rest.every((group) => /^\d{3}$/.test(group)))
    return first + rest.join("");
  // Indian (lakh) comma grouping — a lead of one or two digits, pairs, then
  // a final three (`12,34,567`) — as mobile and Smart Import read it. No
  // other separator groups that way.
  const last = rest[rest.length - 1] ?? "";
  if (
    separator === "," &&
    rest.length >= 2 &&
    /^\d{1,2}$/.test(first) &&
    rest.slice(0, -1).every((group) => /^\d{2}$/.test(group)) &&
    /^\d{3}$/.test(last)
  )
    return first + rest.join("");
  return null;
}

/**
 * The ledger decimal an amount field's text denotes. A native number field
 * parsed it with the browser's language, so `4,50` in an English browser was
 * booked as 450, silently (w2/120). Here both separators are read the way
 * people write them: with both present the last one is the decimal; a single
 * one followed by other than three digits is the decimal (`4,50` cannot be a
 * thousands group); a single one followed by exactly three digits is read
 * in the dashboard's language — `4.500` and `4,500` are a decimal and a group
 * in English, and in a comma-decimal language either could be meant, so the
 * reader is asked. Commas also group the Indian way (pairs, then a final
 * three: `12,34,567`), as mobile, Smart Import and `bea` read them. Digits
 * and separators from other keyboards count — Persian, Arabic-Indic,
 * Devanagari, Thai, full-width and the rest mobile reads — and direction
 * marks around the sign are stripped, as mobile strips them. Spaces and
 * apostrophes — straight, curly or modifier-letter, as
 * smart punctuation types them — group three digits at a time, and a mark
 * that groups no three is refused rather than stripped and guessed, as
 * `bea` and mobile refuse misgrouped separators. The ledger's `1e3` form
 * works.
 */
export function parseTypedAmount(
  text: string,
  commaDecimal: boolean,
): TypedAmount {
  // Direction marks a right-to-left keyboard or paste leaves around the
  // sign are not part of the number, as mobile strips them. They come out
  // before the trim, so whitespace beside one (a paste's trailing space
  // after the mark) is trimmed with it instead of stranding the number.
  let value = text.replace(/[\u200e\u200f\u061c]/g, "").trim();
  if (!value) return { kind: "empty" };
  value = value
    .replace(OTHER_KEYBOARD_DIGIT, (digit) => {
      const code = digit.codePointAt(0) as number;
      return String(code - DIGIT_ZEROS.find((zero) => code - zero < 10)!);
    })
    .replace(/[\u066b\uff0e]/g, ".")
    .replace(/\uff0c/g, ",")
    .replace(/\uff0b/g, "+")
    .replace(/\uff0d/g, "-")
    // Grouping marks (spaces, apostrophes) come out only where they group
    // three digits, as mobile strips them: a mark anywhere else stays and
    // fails the grammar below, instead of silently renumbering `1'23.45`
    // to 123.45. The Arabic thousands separator is not stripped here: it
    // groups in threes only, checked below.
    .replace(/(\d)[\s'\u2019\u02bc](?=\d{3}(?!\d))/g, "$1")
    .replace(/^\u2212/, "-");
  // The Arabic thousands separator (U+066C) is grouping only, never a
  // decimal mark, and only in threes, as mobile reads it (w21/386): a lead
  // of four digits, a separator inside the fraction, an ASCII comma after
  // it, or an exponent beside it is refused instead of stripped and
  // guessed — stripping it wherever three digits followed booked
  // `0.5٬500` as 0.5500.
  if (value.includes("\u066c")) {
    if (!/^[+-]?\d{1,3}(\u066c\d{3})+(\.\d*)?$/.test(value))
      return { kind: "invalid" };
    value = value.replace(/\u066c/g, "");
  }
  const decimal = (candidate: string): TypedAmount => {
    const parsed = parseDecimalNumber(candidate);
    return parsed === null
      ? { kind: "invalid" }
      : { kind: "decimal", decimal: parsed };
  };
  if (/[eE]/.test(value)) return decimal(value);

  const match = /^([+-]?)([\d.,]+)$/.exec(value);
  if (!match) return { kind: "invalid" };
  const [, sign = "", body = ""] = match;
  const commas = body.split(",").length - 1;
  const dots = body.split(".").length - 1;

  if (commas > 0 && dots > 0) {
    const point = body.lastIndexOf(",") > body.lastIndexOf(".") ? "," : ".";
    const group = point === "," ? "." : ",";
    const at = body.lastIndexOf(point);
    const fraction = body.slice(at + 1);
    const whole = ungroup(body.slice(0, at), group);
    if (whole === null || !/^\d*$/.test(fraction)) return { kind: "invalid" };
    return decimal(`${sign}${whole}.${fraction}`);
  }
  if (commas + dots === 0) return decimal(sign + body);

  const separator = commas > 0 ? "," : ".";
  const parts = body.split(separator);
  if (parts.length > 2) {
    const whole = ungroup(body, separator);
    return whole === null ? { kind: "invalid" } : decimal(sign + whole);
  }
  const [whole = "", fraction = ""] = parts;
  const couldBeGroup = fraction.length === 3 && /^[1-9]\d{0,2}$/.test(whole);
  if (!couldBeGroup) return decimal(`${sign}${whole}.${fraction}`);
  const asGroup = decimal(sign + whole + fraction);
  const asDecimal = decimal(`${sign}${whole}.${fraction}`);
  if (commaDecimal) {
    return asGroup.kind === "decimal" && asDecimal.kind === "decimal"
      ? {
          kind: "ambiguous",
          grouped: asGroup.decimal,
          decimal: asDecimal.decimal,
        }
      : { kind: "invalid" };
  }
  return separator === "." ? asDecimal : asGroup;
}

/** A ledger decimal as a comma-decimal language writes it: `4.500` → `4,500`. */
export function inCommaNotation(decimal: string): string {
  return decimal.replace(".", ",");
}

/**
 * A ledger decimal as the reader should see it: as is, unless the
 * dashboard's language would read that spelling as either of two amounts.
 * German reads `-1.234` as minus one thousand two hundred thirty-four, so
 * there it shows as `-1,234` (w5/1473).
 */
export function readableAmount(decimal: string, commaDecimal: boolean): string {
  const parsed = parseTypedAmount(decimal, commaDecimal);
  return parsed.kind === "ambiguous" && parsed.decimal === decimal
    ? inCommaNotation(decimal)
    : decimal;
}

/**
 * Whether an amount field handed its form an amount the reader has yet to
 * settle. `4.500` is itself a ledger decimal, so handing the form the typed
 * text let every amount check accept it, and German `1.234` was booked as
 * 1.234 (w5/1473). The field hands such an amount over in its comma
 * notation, which no ledger decimal has and every number check refuses;
 * this tells a form it is that, not a typo.
 */
export function isAmbiguousAmount(value: string): boolean {
  return (
    value.includes(",") && parseTypedAmount(value, true).kind === "ambiguous"
  );
}

/**
 * The start of every schema for an `ExactAmountInput` value: it refuses an
 * ambiguous amount before any number check can say "must be a number". The
 * field already asks which amount was meant and offers both readings, so the
 * refusal carries no message of its own and the form shows none.
 */
export function amountText() {
  return z.string().refine((value) => !isAmbiguousAmount(value), {
    message: "",
  });
}
