/**
 * The numbers a structured write accepts: an optional sign, digits with an
 * optional fraction, and an optional exponent the ledger expands. The ledger
 * service's `DECIMAL_NUMBER` (`backend-cluster/ledger` `entry-build.ts`),
 * restated: packages share no code.
 */
const DECIMAL_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * {@link DECIMAL_NUMBER} in words, stated after a refused number's colon: no
 * input schema carries the pattern, to spare the MCP listing's bytes
 * (w23-routine/033), so the refusal is where a caller learns it
 * (w31-routine/457). Stock Beancount 3.2.3 reads more in a file: `1,234.56`
 * grouped in threes, arithmetic such as `(1+2)*3`, and `(12.50)` as 12.50.
 * A structured number takes none of those. The ledger's `NUMBER_RULE` says
 * the same.
 */
const NUMBER_RULE =
  "a number in a structured entry is digits with an optional leading `-` or `+` and an optional `.` fraction, as in 1234.56 or -12.50, with no currency, space or `_`; unlike a Beancount file, it takes no thousands separator, parentheses or arithmetic";

/**
 * Commas grouping the digits in threes, which stock's lexer reads as the
 * digits alone. Only a fraction after them or a second comma shows they are
 * not a decimal mark: `1,000` could be either, so it gets the rule alone, as
 * `0,01` and `1.234,56` do.
 */
const GROUPED_THOUSANDS = /^([+-]?)([1-9]\d{0,2}(?:,\d{3})+)(\.\d*)?$/;

/**
 * The plain decimal a bank or receipt spelling names, when it names one
 * unambiguously: U+2212 `−` for `-`, a currency symbol beside the digits, and
 * thousands separators that cannot be a decimal mark.
 */
function plainDecimalSpelling(value: string): string | undefined {
  const text = value
    .replace(/\u2212/g, "-")
    .replace(/^([+-]?)[$€£¥]|[$€£¥]$/, "$1");
  const grouped = GROUPED_THOUSANDS.exec(text);
  const plain =
    grouped && (grouped[3] !== undefined || grouped[2].split(",").length > 2)
      ? `${grouped[1]}${grouped[2].replace(/,/g, "")}${grouped[3] ?? ""}`
      : text;
  return plain !== value && DECIMAL_NUMBER.test(plain) ? plain : undefined;
}

/**
 * The rewrite a refused number's rule opens with, if it names one. A bank
 * writes a negative amount in parentheses, while Beancount's syntax reads them
 * as grouping, so `(12.50)` is offered both ways.
 */
function decimalRewrite(value: unknown): string {
  if (typeof value !== "string") return "";
  const parenthesized = /^\((.*)\)$/s.exec(value);
  if (!parenthesized) {
    const plain = plainDecimalSpelling(value);
    return plain ? `write it as ${plain}; ` : "";
  }
  const inner = DECIMAL_NUMBER.test(parenthesized[1])
    ? parenthesized[1]
    : plainDecimalSpelling(parenthesized[1]);
  return inner && !/^[+-]/.test(inner)
    ? `write it as -${inner} if the parentheses mark a negative amount, as on a bank statement, or as ${inner} if they only group it, as Beancount's syntax reads them; `
    : "";
}

/**
 * Why a structured entry's number cannot be written, or `null` when it can.
 * The refusal states {@link NUMBER_RULE} after its colon, with the rewrite
 * first when the value spells a plain decimal another way. A bank spelling
 * such as `(12.50)` or `-1,234.56` is the client's to normalize; this only
 * says how.
 */
export function decimalNumberRefusal(value: unknown): string | null {
  if (typeof value === "string" && DECIMAL_NUMBER.test(value)) return null;
  return `is not a decimal number: ${decimalRewrite(value)}${NUMBER_RULE}`;
}
