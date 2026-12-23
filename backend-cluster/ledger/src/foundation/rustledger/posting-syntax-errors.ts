import BigNumber from "bignumber.js";
import {
  divideWithPythonDecimalContext,
  roundWithPythonDecimalContext,
} from "./decimal-context";
import { withStockLines } from "./stock-lines";
import { utcDate } from "./utc-date";

/**
 * What stock's parser refuses in one posting's cost and price that rustledger
 * 0.24.0 loads without a word (w31-routine/120), each with stock's wording:
 *
 *  - a negative per-unit or total price (`10 EUR @ -1.10 USD`): `Negative
 *    prices are not allowed`. The engine keeps the sign, so the entry balanced
 *    as "received 10 EUR and 11 USD" and every weight built on it followed.
 *    Stock also folds the sign and then fails the balance; the error alone is
 *    enough to keep the entry from counting as clean;
 *  - a merge cost (`{*}`): `Cost merging is not supported yet`, and
 *    `Duplicate merge-cost spec` for a second `*`;
 *  - a second amount, date or label in one `{…}`: `Duplicate cost`,
 *    `Duplicate date`, `Duplicate label`. The engine keeps the first;
 *  - a cost and a price in two currencies (`{100.00 USD} @ 90.00 EUR`):
 *    `Cost and price currencies must match: USD != EUR` (w31-routine/148). The engine
 *    books the lot at its cost and keeps the price. A `{}` or a cost with no
 *    currency is no mismatch, and the first amount of the cost spec is the one
 *    stock compares;
 *  - a per-unit cost inside a total cost (`{{100 # 5 USD}}`): `Per-unit cost
 *    may not be specified using total cost syntax`. The engine books 100 per
 *    unit plus 5 in total, where stock keeps only the 5, so the elided leg
 *    moved 1000 USD more than stock books;
 *  - a total price on a posting with no units (`Expenses:Food  @@ 10.00 USD`):
 *    `Total price on a posting without units`. Stock drops the price; the
 *    engine keeps one.
 *
 * The line is read with stock's lexer rules (a `1,000.00` number, a
 * `2026/1/5` date, a string with `\"` in it is one label, a comma inside one is
 * not a separator) and its grammar for a posting: units, an optional cost
 * spec, an optional `@` or `@@` price. A price or a cost number may be an
 * expression (`@ (1-2.1) USD`), evaluated the way Python's `Decimal` does, so
 * the message shows the number stock shows. A line that does not read as a
 * posting in that grammar is left alone: stock refuses it as a syntax error,
 * and so does the engine.
 *
 * Six syntax errors are read here too, for `stock-syntax-errors.ts`:
 *
 *  - a currency that runs into a `-` (`1 QAB-`, w31-routine/154). Stock's currency
 *    ends in a capital or a digit, so it reads `QAB` and then a `-` its grammar
 *    cannot take; the engine reads one currency named `QAB-`. See
 *    {@link postingCurrencyMinus};
 *  - a keyword where a currency goes (`1 TRUE-`, w31-routine/157). Stock's lexer reads
 *    `TRUE`, `FALSE` and `NULL` as a bool and a null before it reads a
 *    currency; the engine reads one currency named `TRUE-`. See
 *    {@link postingKeywordCurrency};
 *  - a token after a posting's amount, cost or price (`1 QAB -`, `1 QAB ,`,
 *    w31-routine/157), and after a number with no currency (`-3.00 #food`,
 *    `@ 1 ~`, w31-routine/297), which the engine skips. See
 *    {@link postingStrayToken};
 *  - a cost the engine reads short (w31-routine/242): a second number in one of its
 *    amounts (`{1 500.00 USD}`, a thousands group written with a space), which
 *    the engine skips, keeping the first, and a second cost or one after the
 *    price (`{1 USD} {1500 USD}`, `@ 2 USD {3 USD}`). See
 *    {@link postingStrayToken}'s `readShort`;
 *  - any other token stock's `cost_spec` refuses before the cost's close
 *    (`{10.00 | USD}`, `{10.0)0 USD}`, `{~10.00 USD}`, w31-routine/291), which the
 *    engine mostly skips. See {@link costRefusal};
 *  - a number expression in the units or the price that stock's grammar
 *    gives up on, at the line's end (`-5.00 +`, `@ 1.10 *`) or at a token
 *    (`5 - @ 1 USD`), w31-routine/292. The engine reads most past. See
 *    {@link postingStrayToken}.
 *
 * {@link stockTokenAt} names a token the way stock's grammar does in those
 * messages. {@link postingAmounts} gives a posting's units and price as stock
 * reads them, for `total-rounding.ts` (w31-routine/174).
 */

export interface PostingSyntaxError {
  code: string;
  message: string;
}

type Op =
  | "{"
  | "}"
  | "{{"
  | "}}"
  | "@"
  | "@@"
  | ","
  | "#"
  | "*"
  | "+"
  | "-"
  | "/"
  | "("
  | ")";

/** A token and where it stands in the text read: from `start`, up to `end`. */
type Token = (
  | { kind: "number"; text: string }
  | { kind: "date"; text: string }
  | { kind: "string"; value: string }
  | { kind: "currency"; text: string }
  | { kind: "op"; op: Op }
) & { start: number; end: number };

const WHITESPACE = /[ \t\r]+/y;
const STRING = withStockLines(/"((?:[^\\"]|\\.)*)"/y);
const ESCAPE = withStockLines(/\\(.)/gu);
const DATE = /\d{4,}[-/]\d+[-/]\d+/y;
const NUMBER = /(?:\d[\d,]*\d|\d)(?:\.\d*)?/y;
/**
 * A currency as stock's lexer reads one: a capital, then capitals, digits and
 * `'._-`, ending in a capital or a digit, or a futures contract (`/` and a run
 * with a capital in it). `QAB.` is `QAB` and then a `.` (w31-routine/154).
 */
export const STOCK_CURRENCY = String.raw`[A-Z][A-Z0-9'._-]*[A-Z0-9]|\/[0-9'._-]*[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?`;
const CURRENCY = new RegExp(`(?:${STOCK_CURRENCY})`, "y");
/** A lone capital is a currency only before whitespace, as stock's lexer reads it. */
const CAPITAL = /[A-Z](?=[ \t\r]|$)/y;
const OPS: readonly Op[] = [
  "{{",
  "}}",
  "@@",
  "{",
  "}",
  "@",
  ",",
  "#",
  "*",
  "+",
  "-",
  "/",
  "(",
  ")",
];
const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r" };

function matchAt(pattern: RegExp, text: string, at: number): string | null {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? null;
}

/**
 * The tokens of `text` up to a comment, and whether stock's lexer reads all of
 * it: `whole` is false at a character it refuses or a keyword or tag, which
 * `stop` is the offset of, and `tokens` are the ones before it.
 */
function lex(text: string): { tokens: Token[]; whole: boolean; stop: number } {
  const tokens: Token[] = [];
  let at = 0;
  const stop = () => ({ tokens, whole: false, stop: at });
  while (at < text.length) {
    const space = matchAt(WHITESPACE, text, at);
    if (space !== null) {
      at += space.length;
      continue;
    }
    if (text[at] === ";") break;
    if (text[at] === '"') {
      STRING.lastIndex = at;
      const found = STRING.exec(text);
      if (found === null) return stop(); // the string goes on past this line
      tokens.push({
        kind: "string",
        value: found[1]!.replace(ESCAPE, (_, char: string) =>
          Object.hasOwn(ESCAPES, char) ? ESCAPES[char]! : char,
        ),
        start: at,
        end: at + found[0].length,
      });
      at += found[0].length;
      continue;
    }
    // Flex takes the longest match: `2026-01-05` is a date, not `2026`.
    const date = matchAt(DATE, text, at);
    const number = matchAt(NUMBER, text, at);
    if (date !== null && date.length >= (number?.length ?? 0)) {
      tokens.push({
        kind: "date",
        text: date,
        start: at,
        end: at + date.length,
      });
      at += date.length;
      continue;
    }
    if (number !== null) {
      tokens.push({
        kind: "number",
        text: number,
        start: at,
        end: at + number.length,
      });
      at += number.length;
      continue;
    }
    const currency = matchAt(CURRENCY, text, at) ?? matchAt(CAPITAL, text, at);
    if (currency !== null) {
      // These are stock's keywords before they are currencies.
      if (["TRUE", "FALSE", "NULL"].includes(currency)) return stop();
      tokens.push({
        kind: "currency",
        text: currency,
        start: at,
        end: at + currency.length,
      });
      at += currency.length;
      continue;
    }
    // `#tag` is a tag, never a `#` between two cost numbers.
    if (text[at] === "#" && /[A-Za-z0-9_/.-]/u.test(text[at + 1] ?? "")) {
      return stop();
    }
    const op = OPS.find((candidate) => text.startsWith(candidate, at));
    if (op === undefined) return stop();
    tokens.push({ kind: "op", op, start: at, end: at + op.length });
    at += op.length;
  }
  return { tokens, whole: true, stop: at };
}

/** The tokens of `text` up to a comment, or `null` at one stock's lexer would refuse. */
function tokenize(text: string): Token[] | null {
  const { tokens, whole } = lex(text);
  return whole ? tokens : null;
}

/** A `Decimal` as Python holds it: a value and its exponent (`1.10` is 110e-2). */
export interface Decimal {
  value: BigNumber;
  exponent: number;
}

/** An operation's result held to Python's 28 significant digits. */
export function fitted(value: BigNumber, exponent: number): Decimal {
  if (value.isZero() || (value.e ?? 0) - exponent + 1 <= 28) {
    return { value, exponent };
  }
  const rounded = roundWithPythonDecimalContext(value);
  return { value: rounded, exponent: (rounded.e ?? 0) - 27 };
}

/** `a / b` as Python's `Decimal` gives it: exact at the ideal exponent when it can be. */
export function divided(a: Decimal, b: Decimal): Decimal | null {
  if (b.value.isZero()) return null;
  const ideal = a.exponent - b.exponent;
  const quotient = divideWithPythonDecimalContext(a.value, b.value);
  if (quotient.isZero()) return { value: quotient, exponent: ideal };
  const lead = quotient.e ?? 0;
  if (!quotient.times(b.value).eq(a.value)) {
    return { value: quotient, exponent: lead - 27 };
  }
  // The exponents that hold the quotient exactly in 28 digits; the one
  // nearest the ideal wins.
  const largest = lead - quotient.sd() + 1;
  const smallest = lead - 27;
  return {
    value: quotient,
    exponent: Math.min(Math.max(ideal, smallest), largest),
  };
}

/** Python's `str(Decimal)`, as a `Decimal`'s repr holds it: `1E-7`, not `0.0000001`. */
export function decimalText({ value, exponent }: Decimal): string {
  const sign = value.isNegative() ? "-" : "";
  const digits = value.abs().shiftedBy(-exponent).toFixed(0);
  const left = exponent + digits.length;
  const dot = exponent <= 0 && left > -6 ? left : 1;
  let whole: string;
  let fraction = "";
  if (dot <= 0) {
    whole = "0";
    fraction = `.${"0".repeat(-dot)}${digits}`;
  } else if (dot >= digits.length) {
    whole = digits + "0".repeat(dot - digits.length);
  } else {
    whole = digits.slice(0, dot);
    fraction = `.${digits.slice(dot)}`;
  }
  const shift = left - dot;
  const suffix =
    shift === 0 ? "" : `E${shift > 0 ? "+" : "-"}${Math.abs(shift)}`;
  return `${sign}${whole}${fraction}${suffix}`;
}

/** The operations a number expression's reading has open at one level: the whole, or inside a `(`. */
interface OpenLevel {
  /** The signs read before the operand being read, outermost first. */
  signs: Op[];
  /** The left side of a `*` or `/` that waits for its right. */
  product?: { left: Decimal; op: Op };
  /** The left side of a `+` or `-` that waits for its right. */
  sum?: { left: Decimal; op: Op };
}

/** `operand` under `signs`, innermost first, as stock's unary `-` and `+` give it. */
function signed(operand: Decimal, signs: readonly Op[]): Decimal {
  let value = operand;
  for (let at = signs.length - 1; at >= 0; at -= 1) {
    // Python's `-Decimal("0")` and `+Decimal("-0")` are both `0`.
    if (value.value.isZero()) {
      value = { value: value.value.abs(), exponent: value.exponent };
    } else if (signs[at] === "-") {
      // Stock keeps a `+` operand as written; its `-` is Python's
      // `__neg__`, which rounds to 28 digits as every operation does.
      value = fitted(value.value.negated(), value.exponent);
    }
  }
  return value;
}

/** A number token's `Decimal`, as Python's `Decimal` reads it from stock's lexer. */
function literal(text: string): Decimal {
  const plain = text.replace(/,/gu, "").replace(/\.$/u, "");
  const dot = plain.indexOf(".");
  return {
    value: new BigNumber(plain),
    exponent: dot < 0 ? 0 : dot - plain.length + 1,
  };
}

/**
 * A reader over one run of tokens, with stock's precedence. It reads a
 * number expression without recursion, keeping each open `(` and sign on a
 * list, so no nesting can overflow the stack (w31-routine/293).
 */
class Reader {
  private at = 0;

  constructor(private readonly tokens: readonly Token[]) {}

  get done(): boolean {
    return this.at >= this.tokens.length;
  }

  /** The index of the next token to read. */
  get position(): number {
    return this.at;
  }

  private peekOp(...ops: Op[]): Op | null {
    const token = this.tokens[this.at];
    return token?.kind === "op" && ops.includes(token.op) ? token.op : null;
  }

  /** A number expression if one starts here, `undefined` if none does, `null` if it is malformed. */
  numberExpression(): Decimal | null | undefined {
    const token = this.tokens[this.at];
    const starts =
      token?.kind === "number" || this.peekOp("(", "-", "+") !== null;
    return starts ? this.sum() : undefined;
  }

  /**
   * `sum := product (('+' | '-') product)*`, `product := unary (('*' | '/')
   * unary)*`, `unary := ('-' | '+') unary | '(' sum ')' | NUMBER`, read as a
   * loop: an operand's signs and `(`s first, then its number, then what
   * closes over it. `null` at the first token the grammar cannot take, where
   * the reading stops, and at a division by zero, after its divisor.
   */
  private sum(): Decimal | null {
    const outer: OpenLevel[] = [];
    let level: OpenLevel = { signs: [] };
    for (;;) {
      const sign = this.peekOp("-", "+");
      if (sign !== null) {
        this.at += 1;
        level.signs.push(sign);
        continue;
      }
      if (this.peekOp("(") !== null) {
        this.at += 1;
        outer.push(level);
        level = { signs: [] };
        continue;
      }
      const token = this.tokens[this.at];
      if (token?.kind !== "number") return null;
      this.at += 1;
      let operand = literal(token.text);
      // The operand is read: fold it into what waits for it, then read the
      // next operator, or close the `(`s it ends.
      for (;;) {
        operand = signed(operand, level.signs);
        level.signs = [];
        if (level.product !== undefined) {
          const { left, op } = level.product;
          level.product = undefined;
          const product =
            op === "*"
              ? fitted(
                  left.value.times(operand.value),
                  left.exponent + operand.exponent,
                )
              : divided(left, operand);
          if (product === null) return null;
          operand = product;
        }
        const times = this.peekOp("*", "/");
        if (times !== null) {
          this.at += 1;
          level.product = { left: operand, op: times };
          break;
        }
        if (level.sum !== undefined) {
          const { left, op } = level.sum;
          level.sum = undefined;
          operand = fitted(
            op === "+"
              ? left.value.plus(operand.value)
              : left.value.minus(operand.value),
            Math.min(left.exponent, operand.exponent),
          );
        }
        const plus = this.peekOp("+", "-");
        if (plus !== null) {
          this.at += 1;
          level.sum = { left: operand, op: plus };
          break;
        }
        const enclosing = outer.pop();
        if (enclosing === undefined) return operand;
        if (this.peekOp(")") === null) return null;
        this.at += 1;
        level = enclosing;
      }
    }
  }

  currency(): string | undefined {
    const token = this.tokens[this.at];
    if (token?.kind !== "currency") return undefined;
    this.at += 1;
    return token.text;
  }

  hash(): boolean {
    if (this.peekOp("#") === null) return false;
    this.at += 1;
    return true;
  }
}

/** One number expression of a text, as stock's parser evaluates it. */
export interface NumberExpression {
  /** Where its first token starts in the text, and where its last one ends. */
  start: number;
  end: number;
  value: Decimal;
  /** Whether it holds a `/`. */
  divides: boolean;
  /** Whether it is one number, with at most a sign: no operator, no parenthesis. */
  literal: boolean;
}

/**
 * The number expressions `text` holds one after another, each read as far as
 * stock's grammar takes it (a `custom` directive takes several in a row), with
 * its value as Python's `Decimal` gives it. Reading stops at a token that
 * starts none, at a malformed one, and at a division by zero, which stock's
 * parser cannot evaluate.
 */
export function numberExpressions(text: string): NumberExpression[] {
  const { tokens } = lex(text);
  const reader = new Reader(tokens);
  const found: NumberExpression[] = [];
  while (!reader.done) {
    const from = reader.position;
    const value = reader.numberExpression();
    if (!value) break;
    const read = tokens.slice(from, reader.position);
    found.push({
      start: read[0]!.start,
      end: read.at(-1)!.end,
      value,
      divides: read.some((token) => token.kind === "op" && token.op === "/"),
      // A sign and its number, or the number alone: anything longer has an
      // operator or a parenthesis.
      literal: read.length <= 2,
    });
  }
  return found;
}

/** Stock's `incomplete_amount`: an optional number, an optional currency, nothing else. */
function incompleteAmount(
  tokens: readonly Token[],
): { number?: Decimal; currency?: string } | null {
  const reader = new Reader(tokens);
  const number = reader.numberExpression();
  if (number === null) return null;
  const currency = reader.currency();
  return reader.done ? { number, currency } : null;
}

/** How stock's messages print a number or currency the text leaves out. */
const MISSING = "<class 'beancount.core.number.MISSING'>";

/** Stock's `str(Amount)`: the number in fixed point (`-20`, not `-2E+1`), or nothing, then the currency. */
function amountText(number: Decimal | undefined, currency: string | undefined) {
  const digits =
    number === undefined
      ? ""
      : number.value.toFixed(Math.max(0, -number.exponent));
  return `${digits} ${currency ?? MISSING}`;
}

/** One amount of a cost spec: its `CompoundAmount` repr, numbers and currency, and whether it has a `#`. */
interface CompoundAmount {
  text: string;
  /** The number before a `#`, or the only one. */
  per: Decimal | undefined;
  /** The number after a `#`. */
  total: Decimal | undefined;
  currency: string | undefined;
  hashed: boolean;
}

/** Stock's `CompoundAmount`, with the repr its messages print. */
function compoundAmount(tokens: readonly Token[]): CompoundAmount | null {
  const reader = new Reader(tokens);
  const per = reader.numberExpression();
  if (per === null) return null;
  const hashed = reader.hash();
  const total = hashed ? reader.numberExpression() : undefined;
  if (total === null) return null;
  const currency = reader.currency();
  if (!reader.done || (hashed && currency === undefined)) return null;
  const decimal = (number: Decimal | undefined) =>
    number === undefined ? MISSING : `Decimal('${decimalText(number)}')`;
  return {
    text: `CompoundAmount(number_per=${decimal(per)}, number_total=${hashed ? decimal(total) : "None"}, currency=${currency === undefined ? MISSING : `'${currency}'`})`,
    per,
    total,
    currency,
    hashed,
  };
}

/** A lexer date as Python's `date` prints it, or `null` when it is no calendar date. */
function isoDate(text: string): string | null {
  const [year, month, day] = text.split(/[-/]/u).map(Number) as [
    number,
    number,
    number,
  ];
  const date = utcDate(year, month - 1, day);
  if (
    year < 1 ||
    year > 9999 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return [
    String(year).padStart(4, "0"),
    String(month).padStart(2, "0"),
    String(day).padStart(2, "0"),
  ].join("-");
}

/**
 * What stock's `cost_spec` reads in a `{…}` (`total`: a `{{…}}`): the errors
 * it adds for the components, in their order, and the first amount, which is
 * the cost it keeps.
 */
function costSpec(
  tokens: readonly Token[],
  total: boolean,
): {
  errors: PostingSyntaxError[];
  cost?: CompoundAmount;
  /** The first date and label, which stock keeps. */
  date?: string;
  label?: string;
} | null {
  if (tokens.length === 0) return { errors: [] };
  const components: Token[][] = [[]];
  for (const token of tokens) {
    if (token.kind === "op" && token.op === ",") components.push([]);
    else components.at(-1)!.push(token);
  }
  const errors: PostingSyntaxError[] = [];
  let cost: CompoundAmount | undefined;
  let date: string | undefined;
  let label: string | undefined;
  const seen = { date: false, label: false, merge: false };
  for (const component of components) {
    const [only, ...rest] = component;
    if (only === undefined) return null; // `{5 USD,}` is a syntax error
    if (rest.length === 0 && only.kind === "op" && only.op === "*") {
      errors.push(
        seen.merge
          ? { code: "COST_MERGE", message: "Duplicate merge-cost spec" }
          : {
              code: "COST_MERGE",
              message: "Cost merging is not supported yet",
            },
      );
      seen.merge = true;
    } else if (rest.length === 0 && only.kind === "date") {
      const written = isoDate(only.text);
      if (written === null) return null;
      if (seen.date) {
        errors.push({
          code: "DUPLICATE_COST_COMPONENT",
          message: `Duplicate date: '${written}'.`,
        });
      }
      seen.date = true;
      date ??= written;
    } else if (rest.length === 0 && only.kind === "string") {
      if (seen.label) {
        errors.push({
          code: "DUPLICATE_COST_COMPONENT",
          message: `Duplicate label: '${only.value}'.`,
        });
      }
      seen.label = true;
      label ??= only.value;
    } else {
      const amount = compoundAmount(component);
      if (amount === null) return null;
      if (cost !== undefined) {
        errors.push({
          code: "DUPLICATE_COST_COMPONENT",
          message: `Duplicate cost: '${amount.text}'.`,
        });
      }
      cost ??= amount;
    }
  }
  if (total && cost?.hashed === true) {
    errors.push({
      code: "TOTAL_COST_PER_UNIT",
      message: `Per-unit cost may not be specified using total cost syntax: '${cost.text}'; ignoring per-unit cost`,
    });
  }
  return { errors, cost, date, label };
}

/** An account as stock's lexer reads one: `{ACCOUNTTYPE}(:{ACCOUNTNAME})+`. */
export const STOCK_ACCOUNT =
  String.raw`(?:[A-Z]|[^\x00-\x7f])(?:[A-Za-z0-9-]|[^\x00-\x7f])*` +
  String.raw`(?::(?:[A-Z0-9]|[^\x00-\x7f])(?:[A-Za-z0-9-]|[^\x00-\x7f])*)+`;

/** A posting line: its indent, an optional flag, and the account (group 1). */
export const POSTING_HEAD = new RegExp(
  String.raw`^[ \t]+(?:[*!&#?%][ \t]*|[A-Z][ \t]+)?(${STOCK_ACCOUNT})`,
  "u",
);

/**
 * Inside a single-line `{…}` cost spec, stepping past quoted labels so a
 * `}`, `{`, `#`, digit run, or operator inside `"…"` never cuts the scan
 * short or mimics a cost token (w31-routine/580, w31-routine/583).
 */
export const COST_INNER = String.raw`(?:[^"{}\n]|"(?:[^"\\\n]|\\[^\n])*")*`;

const isOp = (token: Token | undefined, ...ops: Op[]) =>
  token?.kind === "op" && ops.includes(token.op);

/** A posting line as stock's grammar reads it: units, a cost spec's tokens, a price. */
interface ReadPosting {
  account: string;
  /** Where the text after the account starts: tokens' offsets count from it. */
  offset: number;
  units: { number?: Decimal; currency?: string };
  /** Where the units end, counted from `offset`: 0 when the line has none. */
  unitsEnd: number;
  /**
   * The tokens inside `{…}` (`total`: `{{…}}`), where the inside starts and
   * ends, and where the braces do (`from` the first, up to `to`).
   */
  cost?: {
    total: boolean;
    tokens: Token[];
    start: number;
    end: number;
    from: number;
    to: number;
  };
  /** The `@` price (`total`: `@@`). */
  price?: { total: boolean; number?: Decimal; currency?: string };
  /** Where the price's `@` starts, counted from `offset`, when the line has one. */
  priceFrom?: number;
  /** Where the price ends, counted from `offset`, when the line has one. */
  priceEnd?: number;
}

/**
 * A posting line in stock's grammar for a posting (units, an optional cost
 * spec, an optional `@` or `@@` price), or `null` when the line does not read
 * as one: stock refuses it as a syntax error, and so does the engine.
 */
function readPosting(line: string): ReadPosting | null {
  const account = POSTING_HEAD.exec(line);
  if (account === null) return null;
  const tokens = tokenize(line.slice(account[0].length));
  if (tokens === null) return null;
  let at = tokens.findIndex((token) => isOp(token, "{", "{{", "@", "@@"));
  if (at < 0) at = tokens.length;
  const units = incompleteAmount(tokens.slice(0, at));
  if (units === null) return null;
  const read: ReadPosting = {
    account: account[1]!,
    offset: account[0].length,
    units,
    unitsEnd: at > 0 ? tokens[at - 1]!.end : 0,
  };
  if (isOp(tokens[at], "{", "{{")) {
    const total = isOp(tokens[at], "{{");
    const end = tokens.findIndex(
      (token, index) => index > at && isOp(token, "{", "{{", "}", "}}"),
    );
    if (end < 0 || !isOp(tokens[end], total ? "}}" : "}")) return null;
    read.cost = {
      total,
      tokens: tokens.slice(at + 1, end),
      start: tokens[at]!.end,
      end: tokens[end]!.start,
      from: tokens[at]!.start,
      to: tokens[end]!.end,
    };
    at = end + 1;
  }
  if (isOp(tokens[at], "@", "@@")) {
    const price = incompleteAmount(tokens.slice(at + 1));
    if (price === null) return null;
    read.price = { total: isOp(tokens[at], "@@"), ...price };
    read.priceFrom = tokens[at]!.start;
    read.priceEnd = tokens.at(-1)!.end;
  } else if (at < tokens.length) {
    return null;
  }
  return read;
}

/**
 * The errors stock's parser reports for a posting line's cost spec and price,
 * at the posting's own line, or none when the line is not a posting stock
 * reads.
 */
export function postingSyntaxErrors(line: string): PostingSyntaxError[] {
  // Every error here needs a cost spec or a price; most postings have neither.
  if (!/[{@]/u.test(line)) return [];
  const posting = readPosting(line);
  if (posting === null) return [];

  const errors: PostingSyntaxError[] = [];
  let cost: CompoundAmount | undefined;
  if (posting.cost !== undefined) {
    const found = costSpec(posting.cost.tokens, posting.cost.total);
    if (found === null) return [];
    errors.push(...found.errors);
    cost = found.cost;
  }
  if (posting.price !== undefined) {
    const { number, currency } = posting.price;
    // `-0` is not below zero, so stock accepts it.
    if (
      number !== undefined &&
      number.value.isNegative() &&
      !number.value.isZero()
    ) {
      errors.push({
        code: "NEGATIVE_PRICE",
        message: `Negative prices are not allowed: ${amountText(number, currency)} (see http://furius.ca/beancount/doc/bug-negative-prices for workaround)`,
      });
    }
    if (posting.price.total && posting.units.number === undefined) {
      // Stock prints the price with its sign dropped, then drops the price,
      // so it compares no currency with the cost.
      const unsigned = number && { ...number, value: number.value.abs() };
      errors.push({
        code: "TOTAL_PRICE_WITHOUT_UNITS",
        message: `Total price on a posting without units: ${amountText(unsigned, currency)}.`,
      });
    } else if (
      cost?.currency !== undefined &&
      currency !== undefined &&
      cost.currency !== currency
    ) {
      errors.push({
        code: "COST_PRICE_CURRENCY",
        message: `Cost and price currencies must match: ${cost.currency} != ${currency}`,
      });
    }
  }
  return errors;
}

/** The errors after which stock books the posting without its price. */
const PRICE_IGNORED: ReadonlySet<string> = new Set([
  "TOTAL_PRICE_WITHOUT_UNITS",
  "COST_PRICE_CURRENCY",
]);

/**
 * `line`, a posting line, with its price blanked where stock reports it and
 * books the posting without it in balances: a total price on a posting with
 * no units, which stock drops, and a price in another currency than the
 * cost, whose weight is the cost's (w31-routine/148). Since 0.25 the engine
 * refuses either line and drops the transaction (w6/m14). Stock keeps the
 * second price, which `mismatched-prices.ts` puts back. `line` itself
 * otherwise; no column moves.
 */
export function withoutStockIgnoredPrice(line: string): string {
  if (!line.includes("@")) return line;
  if (!postingSyntaxErrors(line).some(({ code }) => PRICE_IGNORED.has(code))) {
    return line;
  }
  const posting = readPosting(line)!;
  const from = posting.offset + posting.priceFrom!;
  const to = posting.offset + posting.priceEnd!;
  return line.slice(0, from) + " ".repeat(to - from) + line.slice(to);
}

/**
 * The price stock keeps on a posting line it reports `Cost and price
 * currencies must match` for: a `@@` total divided by the units, and a
 * negative one with its sign dropped, as its parser does. `undefined` for any
 * other line, and for a price with no number.
 */
export function mismatchedPrice(
  line: string,
): { number: string; currency: string } | undefined {
  if (
    !postingSyntaxErrors(line).some(
      ({ code }) => code === "COST_PRICE_CURRENCY",
    )
  ) {
    return undefined;
  }
  const { units, price } = readPosting(line)!;
  if (price?.number === undefined) return undefined;
  const written = { ...price.number, value: price.number.value.abs() };
  const perUnit = price.total
    ? (divided(written, {
        ...units.number!,
        value: units.number!.value.abs(),
      }) ?? { value: new BigNumber(0), exponent: 0 })
    : written;
  return {
    number: perUnit.value.toFixed(Math.max(0, -perUnit.exponent)),
    currency: price.currency!,
  };
}

/**
 * `line`, a posting line, with each cost component stock reports as a
 * repeat (`Duplicate cost`, `Duplicate date`, `Duplicate label`) blanked
 * with the comma before it: stock books the first (w6/m14), where 0.25
 * refuses the line and drops the transaction. `line` itself otherwise; no
 * column moves.
 */
export function withoutStockRepeatedCostParts(line: string): string {
  if (!line.includes(",")) return line;
  const posting = readPosting(line);
  if (
    posting?.cost === undefined ||
    !costSpec(posting.cost.tokens, posting.cost.total)?.errors.some(
      ({ code }) => code === "DUPLICATE_COST_COMPONENT",
    )
  ) {
    return line;
  }
  const seen = new Set<string>();
  let written = line;
  let comma: Token | undefined;
  let component: Token[] = [];
  const close = () => {
    const [only] = component;
    const kind =
      component.length !== 1
        ? "cost"
        : only!.kind === "date"
          ? "date"
          : only!.kind === "string"
            ? "label"
            : isOp(only, "*")
              ? "merge"
              : "cost";
    if (kind !== "merge" && seen.has(kind) && comma !== undefined) {
      const from = posting.offset + comma.start;
      const to = posting.offset + component.at(-1)!.end;
      written =
        written.slice(0, from) + " ".repeat(to - from) + written.slice(to);
    }
    seen.add(kind);
  };
  for (const token of posting.cost.tokens) {
    if (!isOp(token, ",")) {
      component.push(token);
      continue;
    }
    close();
    comma = token;
    component = [];
  }
  close();
  return written;
}

/** A posting line's amounts as stock reads them; numbers may be expressions. */
export interface PostingAmounts {
  account: string;
  /** The units number, or `undefined` where the line leaves it out. */
  units: BigNumber | undefined;
  /** Whether the line has a cost spec, `{…}` or `{{…}}`. */
  cost: boolean;
  /** Its price, `total` for `@@`; a number or currency may be left out. */
  price?: {
    total: boolean;
    number: BigNumber | undefined;
    currency: string | undefined;
  };
}

/**
 * A posting line's account, units and price as stock's parser reads them,
 * expressions evaluated the way Python's `Decimal` does, or `undefined` when
 * the line is not a posting stock reads.
 */
export function postingAmounts(line: string): PostingAmounts | undefined {
  const posting = readPosting(line);
  if (posting === null) return undefined;
  const { price } = posting;
  return {
    account: posting.account,
    units: posting.units.number?.value,
    cost: posting.cost !== undefined,
    ...(price === undefined
      ? {}
      : {
          price: {
            total: price.total,
            number: price.number?.value,
            currency: price.currency,
          },
        }),
  };
}

/** A posting line's currencies as stock's booking first reads them. */
export interface PostingCurrencies {
  account: string;
  /** The account alone: stock's auto posting, which takes the residual. */
  auto: boolean;
  /** The units' currency, `undefined` where the line leaves it out. */
  units: string | undefined;
  /**
   * The cost spec's currency, when the line has a cost spec, and where one
   * left out is written into it: `before` the currency and `after` it, at
   * offset `at` of the line. `insert` is left out for a merge cost (`{*}`).
   */
  cost?: {
    currency: string | undefined;
    insert?: { at: number; before: string; after: string };
  };
  /**
   * The price's currency, when the line has a price, and where one left out
   * of a price with a number is written into it: `before` the currency, at
   * offset `at` of the line, after the number (`@ 120.00` → `@ 120.00 USD`,
   * w31-routine/300). `insert` is left out for a price that writes its currency or
   * no number, and for a `@@` with no units, a price stock's parser drops.
   */
  price?: {
    currency: string | undefined;
    insert?: { at: number; before: string };
  };
  /**
   * Where the units currency goes on a line that leaves it out at a cost or a
   * price, which stock takes from the account's holdings (w31-routine/245): `before`
   * it, at offset `at`, after the units number or the account. Left out for
   * a line that writes the currency, and for a `@@` with no units, a price
   * stock's parser drops.
   */
  unitsInsert?: { at: number; before: string };
}

/**
 * A posting line's units, cost and price currencies as stock's parser reads
 * them, for `cost-currency.ts` (w31-routine/198), or `undefined` when the line is not
 * a posting stock reads. A cost's currency goes after its amount (`{10}` →
 * `{10 USD}`), alone in an empty cost (`{}` → `{USD}`), and first in a cost
 * of a date or a label only (`{2026-02-01}` → `{USD, 2026-02-01}`).
 */
export function postingCurrencies(line: string): PostingCurrencies | undefined {
  const posting = readPosting(line);
  if (posting === null) return undefined;
  const { units, price } = posting;
  const read: PostingCurrencies = {
    account: posting.account,
    auto:
      units.number === undefined &&
      units.currency === undefined &&
      posting.cost === undefined &&
      price === undefined,
    units: units.currency,
  };
  if (posting.cost !== undefined) {
    const { tokens, total, start, end } = posting.cost;
    const found = costSpec(tokens, total);
    if (found === null) return undefined;
    const components: Token[][] = [[]];
    for (const token of tokens) {
      if (isOp(token, ",")) components.push([]);
      else components.at(-1)!.push(token);
    }
    const merge = (component: Token[]) =>
      component.length === 1 && isOp(component[0], "*");
    const other = (component: Token[]) =>
      merge(component) ||
      (component.length === 1 &&
        (component[0]!.kind === "date" || component[0]!.kind === "string"));
    const amount = components.find(
      (component) => component.length > 0 && !other(component),
    );
    const merged = components.some(merge);
    const insert =
      tokens.length === 0
        ? { at: end, before: "", after: "" }
        : amount !== undefined
          ? { at: amount.at(-1)!.end, before: " ", after: "" }
          : { at: start, before: "", after: ", " };
    read.cost = {
      currency: found.cost?.currency,
      ...(merged
        ? {}
        : {
            insert: {
              ...insert,
              at: insert.at + posting.offset,
            },
          }),
    };
  }
  const priced =
    price !== undefined && !(price.total && units.number === undefined);
  if (price !== undefined) {
    read.price = {
      currency: price.currency,
      ...(priced && price.number !== undefined && price.currency === undefined
        ? {
            insert: { at: posting.offset + posting.priceEnd!, before: " " },
          }
        : {}),
    };
  }
  if (units.currency === undefined && (read.cost !== undefined || priced)) {
    read.unitsInsert =
      units.number === undefined
        ? { at: posting.offset, before: "  " }
        : { at: posting.offset + posting.unitsEnd, before: " " };
  }
  return read;
}

/** A posting line as stock's parser holds it, each number a `Decimal`. */
export interface PostingDecimals {
  account: string;
  /** Where the account ends on the line. */
  accountEnd: number;
  units: { number?: Decimal; currency?: string };
  /** Its cost spec, when the line has one. */
  cost?: {
    /** A `{{…}}`. */
    total: boolean;
    /** Its first amount; `undefined` in `{}` and a date or a label alone. */
    amount?: {
      per?: Decimal;
      total?: Decimal;
      hashed: boolean;
      currency?: string;
    };
    /** Its date and label, the first of each, which stock keeps. */
    date?: string;
    label?: string;
    /** Whether stock's parser reports it: `{*}`, a component twice, a `#` in `{{…}}`. */
    refused: boolean;
    /** Where the braces start on the line, and end. */
    from: number;
    to: number;
  };
  /** Its `@` price (`total`: `@@`), as written. */
  price?: { total: boolean; number?: Decimal; currency?: string };
}

/**
 * A posting line's units, cost spec and price as stock's parser reads them,
 * numbers held as Python's `Decimal` holds them, for
 * `interpolation-rounding.ts` (w31-routine/199), or `undefined` when the line is not a
 * posting stock reads.
 */
export function postingDecimals(line: string): PostingDecimals | undefined {
  const posting = readPosting(line);
  if (posting === null) return undefined;
  const read: PostingDecimals = {
    account: posting.account,
    accountEnd: posting.offset,
    units: posting.units,
  };
  if (posting.cost !== undefined) {
    const found = costSpec(posting.cost.tokens, posting.cost.total);
    if (found === null) return undefined;
    const amount = found.cost;
    read.cost = {
      total: posting.cost.total,
      ...(amount === undefined
        ? {}
        : {
            amount: {
              per: amount.per,
              total: amount.total,
              hashed: amount.hashed,
              currency: amount.currency,
            },
          }),
      ...(found.date === undefined ? {} : { date: found.date }),
      ...(found.label === undefined ? {} : { label: found.label }),
      refused: found.errors.length > 0,
      from: posting.offset + posting.cost.from,
      to: posting.offset + posting.cost.to,
    };
  }
  if (posting.price !== undefined) read.price = posting.price;
  return read;
}

/** Where stock's parser stands after a currency, and the tokens it lists as expected there. */
const AFTER_UNITS = "end of file or EOL or ATAT or AT";
const AFTER_COST = "RCURL or COMMA";
const AFTER_TOTAL_COST = "RCURLCURL or COMMA";
const AFTER_PRICE = "end of file or EOL";

/**
 * What stock's grammar expects after `read`, a posting's tokens that end in a
 * currency: after its units, in a `{…}` or `{{…}}` cost, or after its price.
 * `undefined` when `read` does not read as the start of a posting, since
 * stock's syntax error is then an earlier one.
 */
function expectedAfterCurrency(read: readonly Token[]): string | undefined {
  let at = read.findIndex((token) => isOp(token, "{", "{{", "@", "@@"));
  if (at < 0) return incompleteAmount(read) === null ? undefined : AFTER_UNITS;
  if (incompleteAmount(read.slice(0, at)) === null) return undefined;
  if (isOp(read[at], "{", "{{")) {
    const total = isOp(read[at], "{{");
    const end = read.findIndex(
      (token, index) => index > at && isOp(token, "{", "{{", "}", "}}"),
    );
    if (end < 0) {
      // The currency is in the cost spec: each component before it must read.
      const inner = read.slice(at + 1);
      let comma = inner.length - 1;
      while (comma >= 0 && !isOp(inner[comma], ",")) comma -= 1;
      if (comma >= 0 && costSpec(inner.slice(0, comma), total) === null) {
        return undefined;
      }
      if (compoundAmount(inner.slice(comma + 1)) === null) return undefined;
      return total ? AFTER_TOTAL_COST : AFTER_COST;
    }
    if (!isOp(read[end], total ? "}}" : "}")) return undefined;
    if (costSpec(read.slice(at + 1, end), total) === null) return undefined;
    at = end + 1;
  }
  if (!isOp(read[at], "@", "@@")) return undefined;
  return incompleteAmount(read.slice(at + 1)) === null
    ? undefined
    : AFTER_PRICE;
}

/** The `-'._` run the engine reads as the rest of a currency (`QAB-`, `QAB-.`). */
const CURRENCY_TAIL = /^[-'._]*/u;

/**
 * A posting line's currency that runs into a `-` (`1 QAB-`, `{1 QAB-}`,
 * `@ 1 QAB-`, w31-routine/154): stock's lexer ends the currency at its last capital or
 * digit, and its grammar takes no `-` there, so the posting is the syntax
 * error `unexpected MINUS` at the `-`. The engine reads one currency named
 * `QAB-` and loads it clean. Returns the `-`'s column (from 0), the currency
 * as the engine reads it, and the tokens stock expected; `undefined` when no
 * currency runs into a `-`, or when the line before it does not read as a
 * posting (stock's error is then an earlier one).
 */
export function postingCurrencyMinus(
  line: string,
): { column: number; written: string; expecting: string } | undefined {
  const account = POSTING_HEAD.exec(line);
  if (account === null) return undefined;
  const offset = account[0].length;
  const text = line.slice(offset);
  const { tokens } = lex(text);
  const at = tokens.findIndex(
    (token, index) =>
      token.kind === "currency" &&
      isOp(tokens[index + 1], "-") &&
      tokens[index + 1]!.start === token.end,
  );
  if (at < 0) return undefined;
  const currency = tokens[at]!;
  const expecting = expectedAfterCurrency(tokens.slice(0, at + 1));
  if (expecting === undefined) return undefined;
  const tail = CURRENCY_TAIL.exec(text.slice(currency.end))![0];
  return {
    column: offset + currency.end,
    written: text.slice(currency.start, currency.end + tail.length),
    expecting,
  };
}

/** Stock's keywords, as its lexer reads them when no key goes on (`balances` is `balance` and an invalid `s`). */
const STOCK_KEYWORD =
  /txn|balance|open|close|commodity|pad|event|query|custom|price|note|document|pushtag|poptag|pushmeta|popmeta|option|plugin|include/y;
const STOCK_KEY = /[a-z][A-Za-z0-9_-]+(?=:)/y;
const STOCK_ACCOUNT_TOKEN = new RegExp(STOCK_ACCOUNT, "uy");
const STOCK_CURRENCY_TOKEN = /[A-Z][A-Z0-9'._-]*[A-Z0-9]/y;
const FUTURES_CURRENCY = /\/[0-9'._-]*[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?/y;
const STOCK_BOOL = /TRUE|FALSE|NULL/y;
const STOCK_TAG = /[#^][A-Za-z0-9_/.-]+/y;
/** A number as stock's lexer takes one, then refuses unless it reads its commas ({@link stockReadsCommas}). */
const STOCK_NUMBER = /(?:\d[\d,]+\d|\d+)(?:\.\d*)?/y;

/**
 * Whether stock reads the commas in `number`, a number its lexer took
 * (`1,234.56`), or refuses it: `ValueError: Invalid number format` (w31-routine/321).
 * Its `pydecimal_from_cstring` (beancount 3.2.3) checks no comma among the
 * first three characters, wants three digits before each later one since the
 * comma before it, and three after the last before the `.` or the end. So
 * `1,234`, `123,456` and `1,,234` read, and `1,2`, `1,00`, `12,34.5`,
 * `1234,567` and `12,,345` do not.
 */
export function stockReadsCommas(number: string): boolean {
  let digits = 0;
  let comma = false;
  for (let at = 0; at < number.length; at += 1) {
    const char = number[at];
    if (char === ".") break;
    if (char !== ",") {
      digits += 1;
    } else if (at > 2 && digits !== 3) {
      return false;
    } else {
      comma = true;
      digits = 0;
    }
  }
  return !comma || digits === 3;
}
const PUNCTUATION: ReadonlyArray<readonly [string, string]> = [
  ["@@", "ATAT"],
  ["@", "AT"],
  ["{{", "LCURLCURL"],
  ["}}", "RCURLCURL"],
  ["{", "LCURL"],
  ["}", "RCURL"],
  [",", "COMMA"],
  ["~", "TILDE"],
  ["+", "PLUS"],
  ["-", "MINUS"],
  ["/", "SLASH"],
  ["(", "LPAREN"],
  [")", "RPAREN"],
  ["*", "ASTERISK"],
  [":", "COLON"],
  ["|", "PIPE"],
  ["#", "HASH"],
  ["!", "FLAG"],
  ["&", "FLAG"],
  ["?", "FLAG"],
  ["%", "FLAG"],
];

/**
 * The token stock's lexer reads at `at` in `line`, by the name its grammar's
 * syntax errors give it (`CURRENCY`, `STRING`, `MINUS`), and where it ends.
 * Flex takes the longest match, and the earlier rule on a tie: `TRUE` is a
 * `BOOL`, `TRUE1` a `CURRENCY`, `USD:X` an `ACCOUNT`, `ab:` a `KEY`. A lone
 * capital is a `CAPITAL` only before whitespace or a line break that does not
 * end the file (`endsFile`). `undefined` where the lexer reads an invalid token
 * (`X}`, `.5`, `1,00`), or a string that does not close on the line, whose
 * error stock places on the line it closes on.
 */
export function stockTokenAt(
  line: string,
  at: number,
  endsFile: boolean,
): { name: string; end: number } | undefined {
  const char = line[at];
  if (char === undefined) return undefined;
  const sticky = (pattern: RegExp) => matchAt(pattern, line, at);
  const token = (name: string, length: number) => ({ name, end: at + length });
  if (char === '"') {
    const string = sticky(STRING);
    return string === null ? undefined : token("STRING", string.length);
  }
  if (/\d/u.test(char)) {
    const date = sticky(DATE);
    if (date !== null) return token("DATE", date.length);
    const number = sticky(STOCK_NUMBER)!;
    return stockReadsCommas(number)
      ? token("NUMBER", number.length)
      : undefined;
  }
  if (/[A-Z]|\P{ASCII}/u.test(char)) {
    const account = sticky(STOCK_ACCOUNT_TOKEN)?.length ?? 0;
    const currency = sticky(STOCK_CURRENCY_TOKEN)?.length ?? 0;
    const keyword = sticky(STOCK_BOOL);
    if (keyword !== null && keyword.length >= Math.max(account, currency)) {
      return token(keyword === "NULL" ? "NONE" : "BOOL", keyword.length);
    }
    if (currency > 0 && currency >= account) {
      return token("CURRENCY", currency);
    }
    if (account > 0) return token("ACCOUNT", account);
    const next = line[at + 1];
    const capital =
      /[A-Z]/u.test(char) &&
      (next === " " || next === "\t" || (next === undefined && !endsFile));
    return capital ? token("CAPITAL", 1) : undefined;
  }
  if (char === "/") {
    const futures = sticky(FUTURES_CURRENCY);
    if (futures !== null) return token("CURRENCY", futures.length);
  }
  if (char === "#" || char === "^") {
    const tag = sticky(STOCK_TAG);
    if (tag !== null) return token(char === "#" ? "TAG" : "LINK", tag.length);
  }
  if (/[a-z]/u.test(char)) {
    const key = sticky(STOCK_KEY);
    if (key !== null) return token("KEY", key.length);
    const keyword = sticky(STOCK_KEYWORD);
    return keyword === null
      ? undefined
      : token(keyword.toUpperCase(), keyword.length);
  }
  const punctuation = PUNCTUATION.find(([text]) => line.startsWith(text, at));
  return punctuation && token(punctuation[1], punctuation[0].length);
}

/**
 * A keyword where a posting's currency goes, with any `-'._` run the engine
 * reads as the rest of a currency (`TRUE-`, `NULL.`): not a longer currency
 * (`TRUE-1`) or an account (`TRUE-:Cash`).
 */
const KEYWORD_CURRENCY =
  /(TRUE|FALSE|NULL)(?![A-Z0-9'._-]*[A-Z0-9])[-'._]*(?![A-Za-z:]|\P{ASCII})/uy;

/**
 * A posting's units, cost or price whose currency is a keyword the engine
 * reads as part of a currency (`1 TRUE-`, `{1 FALSE-}`, `@ 1 NULL-`, w31-routine/157):
 * stock's lexer reads `TRUE` as a bool before it reads a currency, so the
 * posting is the syntax error `unexpected BOOL` (`NONE` for `NULL`) at the
 * keyword, with the tokens stock expected; the engine books a currency named
 * `TRUE-`, and drops a bare `TRUE`, so `1 TRUE` takes the other postings'
 * currency. Returns the keyword's column (from 0), the token stock names, the
 * currency as the engine reads it and the expected tokens; `undefined` when no
 * number expression ends right before the keyword or the line before it is no
 * posting stock reads.
 */
export function postingKeywordCurrency(line: string):
  | {
      column: number;
      unexpected: string;
      written: string;
      expecting: string;
    }
  | undefined {
  const account = POSTING_HEAD.exec(line);
  if (account === null) return undefined;
  const offset = account[0].length;
  const text = line.slice(offset);
  const { tokens, whole, stop } = lex(text);
  const last = tokens.at(-1);
  if (whole || !(last?.kind === "number" || isOp(last, ")"))) return undefined;
  KEYWORD_CURRENCY.lastIndex = stop;
  const found = KEYWORD_CURRENCY.exec(text);
  if (found === null) return undefined;
  const keyword = found[1]!;
  const expecting = expectedAfterCurrency([
    ...tokens,
    {
      kind: "currency",
      text: keyword,
      start: stop,
      end: stop + keyword.length,
    },
  ]);
  if (expecting === undefined) return undefined;
  return {
    column: offset + stop,
    unexpected: keyword === "NULL" ? "NONE" : "BOOL",
    written: found[0],
    expecting,
  };
}

/** The names stock's grammar gives the cost's braces. */
const BRACE_NAMES: Readonly<Record<string, string>> = {
  "{": "LCURL",
  "{{": "LCURLCURL",
  "}": "RCURL",
  "}}": "RCURLCURL",
};

/**
 * What the engine refuses itself after a posting's amount, cost or price, or
 * reads as more of it: a number, a currency, a capital or a `(`. A `{` or `{{`
 * there it reads as a second cost and skips, or as the cost after a price
 * (w31-routine/242).
 */
const ENGINE_REFUSES_AFTER_POSTING: ReadonlySet<string> = new Set([
  "NUMBER",
  "CURRENCY",
  "CAPITAL",
  "LPAREN",
]);

/** The braces that open a cost, as stock's grammar names them. */
const COST_OPENS: ReadonlySet<string> = new Set(["LCURL", "LCURLCURL"]);

/** A posting's syntax error after its amount: see {@link postingStrayToken}. */
interface PostingStray {
  column: number;
  unexpected: string;
  /** The tokens stock expected there, `null` when too many to list. */
  expecting: string | null;
  /** The engine refuses it itself, so it is not reported; it still ends what stock reads. */
  engineRefuses: boolean;
  /** The posting stops at a token stock's lexer refuses rather than a grammar error. */
  invalidToken?: true;
  /**
   * The engine may refuse it itself or read past it: it is reported only
   * when the engine raised no parse error on the line (w31-routine/291).
   */
  unlessEngineRefuses?: boolean;
  /** What the message says to write instead. */
  hint?: string;
  /**
   * It is the line's end, at `column`: stock names it `EOL`, on the next
   * line, or `end of file` on a file's last line (w31-routine/292).
   */
  atLineEnd?: boolean;
  /** It stands where the posting's amount goes, which it has none of. */
  noAmount?: boolean;
  /**
   * The engine reads the posting's cost short here and loads it clean
   * (w31-routine/242): a second number in a cost's amount, whose text runs from the
   * first number to the second (`written`), or a second cost, or one after
   * the price. Stock drops the transaction, so the engine must not read it
   * (`cost-read-short.ts`).
   */
  readShort?: { written?: string };
}

/** What stock's grammar expects where a number expression needs an operand. */
export const OPERAND = "PLUS or MINUS or LPAREN or NUMBER";
export const OPERAND_HINT =
  "an operator, or the start of an amount, needs a number";
export const PAREN_HINT = "each ( in a number expression needs its )";
/**
 * What stock's grammar expects where a cost's component reads no number: the
 * parser reduces an empty number there and wants a `#` or the currency.
 */
const COMPONENT = "HASH or CAPITAL or CURRENCY";
/** What it expects after a cost's `#` and any total. */
const HASH_CURRENCY = "CAPITAL or CURRENCY";
const COST_HINT =
  'a cost is a number and its currency, then any date and label, each after a comma ({200.00 USD, 2026-01-01, "lot"})';
const HASH_HINT =
  "after a cost's # comes its total, then the currency ({10.00 # 9.95 USD})";
const STARTS_NUMBER = ["NUMBER", "PLUS", "MINUS", "LPAREN"];
const CURRENCIES = ["CURRENCY", "CAPITAL"];

/**
 * The first token stock's grammar refuses in a cost spec (w31-routine/291), read as
 * its `cost_spec` reads one from `from`, just past the `{` (`total`: the
 * `{{`) in `text`. Commas stand between components, and the first may be
 * empty (`{, 1 USD}`). A component is a date, a label, a `*` or an amount: an
 * optional number expression, then its currency, a `#` and an optional total
 * with its currency, or nothing more. The parser's default reductions decide
 * what it says it expected: after a number or a whole component, the cost's
 * close or a comma; where a component reads no number, its `#` or currency;
 * after the `#` and any total, the currency; after an operator, a sign or a
 * `(`, an operand; inside a `(`, too many to list.
 *
 * rustledger 0.24.0 skips most such tokens (`{200.00 | USD}`, `{10.0)0 USD}`,
 * `{~10 USD}`, `{10 USD, #lot}`) and books the lot, where stock drops the
 * transaction, so the refusal is reported `unlessEngineRefuses`: a label after
 * the currency, say, the engine refuses itself. `undefined` when the cost
 * reads to its close, or the reading meets the line's end or a token stock's
 * lexer refuses, which are reported elsewhere.
 */
function costRefusal(
  text: string,
  from: number,
  total: boolean,
): PostingStray | undefined {
  let token: { name: string; start: number; end: number } | undefined;
  const readAt = (at: number) => {
    at += matchAt(WHITESPACE, text, at)?.length ?? 0;
    const found = text[at] === ";" ? undefined : stockTokenAt(text, at, false);
    token = found && { name: found.name, start: at, end: found.end };
  };
  const next = () => readAt(token!.end);
  const sees = (names: readonly string[]) =>
    token !== undefined && names.includes(token.name);
  /**
   * The refusal at the token, with no stray where the reading met the line's
   * end or a token stock's lexer refuses.
   */
  const refuse = (expecting: string | null, hint: string) => ({
    stray: token && {
      column: token.start,
      unexpected: token.name,
      expecting,
      hint,
      engineRefuses: false,
      unlessEngineRefuses: true,
    },
  });
  type Refusal = ReturnType<typeof refuse> | undefined;
  /** A number expression, its `(`s counted rather than recursed into (w31-routine/293). */
  const expression = (): Refusal => {
    let open = 0;
    for (;;) {
      while (sees(["PLUS", "MINUS"])) next();
      if (sees(["LPAREN"])) {
        next();
        open += 1;
        continue;
      }
      if (!sees(["NUMBER"])) return refuse(OPERAND, OPERAND_HINT);
      next();
      // After an operand: an operator, or the `)` of each `(` it ends.
      for (;;) {
        if (sees(["PLUS", "MINUS", "ASTERISK", "SLASH"])) {
          next();
          break;
        }
        if (open === 0) return undefined;
        if (!sees(["RPAREN"])) return refuse(null, PAREN_HINT);
        next();
        open -= 1;
      }
    }
  };
  const component = (): Refusal => {
    if (sees(["DATE", "STRING", "ASTERISK"])) {
      next();
      return undefined;
    }
    const numbered = sees(STARTS_NUMBER);
    const per = numbered ? expression() : undefined;
    if (per !== undefined) return per;
    if (sees(CURRENCIES)) {
      next();
      return undefined;
    }
    if (!sees(["HASH"])) {
      return numbered ? undefined : refuse(COMPONENT, COST_HINT);
    }
    next();
    const sum = sees(STARTS_NUMBER) ? expression() : undefined;
    if (sum !== undefined) return sum;
    if (!sees(CURRENCIES)) return refuse(HASH_CURRENCY, HASH_HINT);
    next();
    return undefined;
  };
  const close = total ? "RCURLCURL" : "RCURL";
  readAt(from);
  for (let first = true; ; first = false) {
    if (first && sees([close])) return undefined;
    // An empty first component: the comma follows the `{` straight away.
    if (!first || !sees(["COMMA"])) {
      const refused = component();
      if (refused !== undefined) return refused.stray;
      if (sees([close])) return undefined;
      if (!sees(["COMMA"])) {
        return refuse(total ? AFTER_TOTAL_COST : AFTER_COST, COST_HINT).stray;
      }
    }
    next();
  }
}

/** Whether `token` starts a number expression where one has just ended: a number or a `(`. */
const startsNumber = (token: Token | undefined) =>
  token?.kind === "number" || isOp(token, "(");

/**
 * The first syntax error stock's grammar meets in one component of a cost
 * when it is a number expression straight after a complete one: before a `#`
 * or the currency (`1 500.00 USD`, `1 (5) USD`, `1 500 # 5 USD`), where it
 * expects the cost's close or a comma (the default reductions leave it no
 * other token), or after the `#` (`10 # 1 500 USD`), where it expects the
 * currency. `"valid"` when the component reads, `"other"` when its first
 * error is another one.
 */
function componentNumberAfterNumber(
  component: readonly Token[],
  total: boolean,
): { first: number; second: number; expecting: string } | "valid" | "other" {
  const reader = new Reader(component);
  const per = reader.numberExpression();
  if (per === null) return "other";
  if (per !== undefined && startsNumber(component[reader.position])) {
    return {
      first: 0,
      second: reader.position,
      expecting: total ? AFTER_TOTAL_COST : AFTER_COST,
    };
  }
  if (reader.hash()) {
    const first = reader.position;
    const after = reader.numberExpression();
    if (after === null) return "other";
    if (after !== undefined && startsNumber(component[reader.position])) {
      return {
        first,
        second: reader.position,
        expecting: "CAPITAL or CURRENCY",
      };
    }
    if (reader.currency() === undefined) return "other";
  } else {
    reader.currency();
  }
  return reader.done ? "valid" : "other";
}

/**
 * A cost's first syntax error when it is a second number expression in one
 * of its amounts (see {@link componentNumberAfterNumber}), which rustledger
 * 0.24.0 skips: it keeps the first number and loads the posting clean, so
 * `2 QAR {1 500.00 USD}` booked a lot at 1 USD (w31-routine/242). `tokens` are the
 * cost's, from after its `{` or `{{` up to its close or the line's end, and
 * `text` is the line they were read from. `undefined` when its first error is
 * another one, or it has none.
 */
function numberAfterNumber(
  text: string,
  tokens: readonly Token[],
  total: boolean,
): PostingStray | undefined {
  let from = 0;
  while (from < tokens.length) {
    let to = tokens.findIndex(
      (token, index) => index >= from && isOp(token, ","),
    );
    if (to < 0) to = tokens.length;
    const component = tokens.slice(from, to);
    const [only, ...rest] = component;
    // `{,` and `{1 USD,,`: stock's error is the comma.
    if (only === undefined) return undefined;
    const other =
      rest.length === 0 &&
      (only.kind === "date" || only.kind === "string" || isOp(only, "*"));
    if (!other) {
      const found = componentNumberAfterNumber(component, total);
      if (found === "other") return undefined;
      if (found !== "valid") {
        const second = component[found.second]!;
        const unexpected = stockTokenAt(text, second.start, false)?.name;
        if (unexpected !== "NUMBER" && unexpected !== "LPAREN") {
          return undefined;
        }
        const after = new Reader(component.slice(found.second));
        const end =
          after.numberExpression() && after.position > 0
            ? component[found.second + after.position - 1]!.end
            : second.end;
        return {
          column: second.start,
          unexpected,
          expecting: found.expecting,
          engineRefuses: false,
          readShort: {
            written: text.slice(component[found.first]!.start, end),
          },
        };
      }
    }
    from = to + 1;
  }
  return undefined;
}

/**
 * A token after a posting's units, cost or price, where stock's grammar takes
 * only the end of the line (`1 QAB -`, `1 QAB {1 USD} ,`, `@ 1 USD ~`,
 * w31-routine/157): the posting is the syntax error `unexpected <TOKEN>` there, with
 * the tokens stock expected; a posting with no amount takes one after its
 * account the same way. The engine skips the token and loads the posting
 * clean. Returns the token's column (from 0), its name, the expected tokens
 * and whether the engine refuses the token itself (a number, a currency, a
 * `(`, a sign before a number, an account with a colon after it, a cost the
 * line never closes, an invalid token); `undefined` when nothing follows, or
 * when the line does not read as a posting up to a currency, a cost's close
 * or a price. A `-` written against the currency is
 * {@link postingCurrencyMinus}'s.
 *
 * A number expression straight after another in one of the cost's amounts
 * (`{1 500.00 USD}`, `{10 # 1 500 USD}`) is the stray too, wherever the cost
 * ends, and so is a `{` or `{{` after the cost or the price: the engine reads
 * the cost short there (`readShort`, w31-routine/242). So is any other token the
 * cost's grammar refuses before its close ({@link costRefusal}, w31-routine/291), and
 * the token or the line's end (`atLineEnd`) where it gives up on the units'
 * or the price's number expression (`-5.00 +`, `@ 1.10 *`, `5 - @ 1 USD`,
 * w31-routine/292). A token after units or a price with no currency is the stray
 * too, reported unlessEngineRefuses (`-3.00 #food`, `@ 1 ~`, w31-routine/297).
 */
export function postingStrayToken(line: string): PostingStray | undefined {
  const account = POSTING_HEAD.exec(line);
  if (account === null) return undefined;
  const offset = account[0].length;
  const text = line.slice(offset);
  const { tokens, whole, stop } = lex(text);
  // Stock drops the posting at an invalid token too, which the engine may
  // read: where the tokens stop short at one, the posting reads no further.
  const invalid =
    !whole &&
    text[stop] !== '"' &&
    stockTokenAt(text, stop, false) === undefined
      ? {
          column: offset + stop,
          unexpected: "",
          expecting: "",
          engineRefuses: true,
          invalidToken: true as const,
        }
      : undefined;
  const stray = strayAfterAmount(text, tokens, whole ? null : stop);
  return stray === undefined
    ? invalid
    : { ...stray, column: offset + stray.column };
}

/** A posting's token after its amount, cost or price: see {@link postingStrayToken}; columns from `text`'s start. */
function strayAfterAmount(
  text: string,
  tokens: readonly Token[],
  stop: number | null,
): PostingStray | undefined {
  /**
   * Where stock's grammar gives up on the number expression `read` began at
   * token `from` (w31-routine/292): at the token the reader stopped at, or at the
   * line's end (`-5.00 +`). After an operator, a sign or a `(` it wanted an
   * operand; after one inside a `(`, more tokens than it lists. The engine
   * refuses some such lines itself (`- (`, `(5 +`, `-5.00 + USD`) and reads
   * past others (`-5.00 +`, `@ 1.10 *`, `5 - @ 1 USD`), where stock drops
   * the transaction, so the error is reported unlessEngineRefuses. A division
   * by zero stops the reader too, which is no syntax error, and a token
   * stock's lexer refuses is its own error.
   */
  const malformed = (read: Reader, from: number): PostingStray | undefined => {
    const at = from + read.position;
    const before = tokens[at - 1]!;
    const operand = isOp(before, "+", "-", "*", "/", "(");
    if (!operand) {
      let depth = 0;
      for (const token of tokens.slice(from, at)) {
        depth += isOp(token, "(") ? 1 : isOp(token, ")") ? -1 : 0;
      }
      if (depth <= 0 || isOp(tokens[at], ")", "+", "-", "*", "/")) {
        return undefined;
      }
    }
    const refused = {
      expecting: operand ? OPERAND : null,
      hint: operand ? OPERAND_HINT : PAREN_HINT,
      engineRefuses: false,
      unlessEngineRefuses: true,
    };
    const column = at < tokens.length ? tokens[at]!.start : stop;
    if (column === null) {
      return {
        column:
          before.end + (matchAt(WHITESPACE, text, before.end)?.length ?? 0),
        unexpected: "EOL",
        atLineEnd: true,
        ...refused,
      };
    }
    const token = stockTokenAt(text, column, false);
    return token && { column, unexpected: token.name, ...refused };
  };
  const units = new Reader(tokens);
  const number = units.numberExpression();
  if (number === null) return malformed(units, 0);
  // Units with no currency go on to their cost and price (w31-routine/292), and a
  // token after them is the stray as after a currency (w31-routine/297). The engine
  // refuses some such lines itself (`4.50 , USD`, `-3.00 7`) and reads past
  // others (`-3.00 #food`), so the error is reported unlessEngineRefuses; so
  // is one after a price with no currency (`@ 1 #food`) or none at all
  // (`@ ,`).
  let currencyLess = units.currency() === undefined && number !== undefined;
  let next = units.position;
  let expecting = AFTER_UNITS;
  if (isOp(tokens[next], "{", "{{")) {
    const open = next;
    const total = isOp(tokens[open], "{{");
    const end = tokens.findIndex(
      (token, index) => index > open && isOp(token, "{", "{{", "}", "}}"),
    );
    const inCost = total ? AFTER_TOTAL_COST : AFTER_COST;
    const short = numberAfterNumber(
      text,
      tokens.slice(open + 1, end < 0 ? tokens.length : end),
      total,
    );
    if (short !== undefined) return short;
    /** Where stock's grammar refuses a token in the cost (w31-routine/291). */
    const refused = () => costRefusal(text, tokens[open]!.end, total);
    // A cost the line never closes is stock's error at the line's end, and
    // the engine's own.
    if (end < 0) {
      return stop === null
        ? {
            column: tokens[open]!.start,
            unexpected: "EOL",
            expecting: inCost,
            engineRefuses: true,
          }
        : refused();
    }
    const inner = tokens.slice(open + 1, end);
    if (costSpec(inner, total) === null) return refused();
    if (!isOp(tokens[end], total ? "}}" : "}")) {
      // The other close, or another `{`, after the cost's components.
      if (inner.length === 0) return refused();
      const wrong = tokens[end]!;
      return {
        column: wrong.start,
        unexpected: BRACE_NAMES[text.slice(wrong.start, wrong.end)]!,
        expecting: inCost,
        engineRefuses: false,
      };
    }
    next = end + 1;
    currencyLess = false;
  }
  if (isOp(tokens[next], "@", "@@")) {
    const price = new Reader(tokens.slice(next + 1));
    if (price.numberExpression() === null) return malformed(price, next + 1);
    currencyLess = price.currency() === undefined;
    next += 1 + price.position;
    expecting = AFTER_PRICE;
  }
  const at = next < tokens.length ? tokens[next]!.start : stop;
  if (at === null) return undefined;
  const before = tokens[next - 1];
  if (before?.kind === "currency") {
    // Stock's lexer reads the currency the same way, not into a longer token.
    if (stockTokenAt(text, before.start, false)?.end !== before.end) {
      return undefined;
    }
    if (text[at] === "-" && before.end === at) return undefined;
  }
  const token = stockTokenAt(text, at, false);
  if (token === undefined) return undefined;
  const signed = token.name === "MINUS" || token.name === "PLUS";
  const engineRefuses =
    ENGINE_REFUSES_AFTER_POSTING.has(token.name) ||
    (token.name === "ACCOUNT" && text[token.end] === ":") ||
    // A colon written against the account that more follows (`:lower`,
    // `:.5`); one that ends it is the colon scan's.
    (token.name === "COLON" && at === 0 && !/^:+[ \t\r]*$/u.test(text)) ||
    (signed && /^[ \t]*[\d(.]/u.test(text.slice(token.end)));
  return {
    column: at,
    unexpected: token.name,
    expecting,
    ...(currencyLess
      ? { engineRefuses: false, unlessEngineRefuses: true }
      : { engineRefuses }),
    noAmount: next === 0,
    // Only a cost or a price stands before a `{` here: after the units it
    // opens the cost.
    ...(COST_OPENS.has(token.name) ? { readShort: {} } : {}),
  };
}
