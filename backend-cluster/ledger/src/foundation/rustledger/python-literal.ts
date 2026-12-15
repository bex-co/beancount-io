/**
 * A value as Python holds it: a plugin config read as a literal, or a
 * metadata number, which is a `Decimal` that no literal reads as.
 */
export type PythonValue =
  | { readonly type: "str"; readonly value: string }
  | { readonly type: "int"; readonly value: bigint }
  | { readonly type: "float"; readonly value: number }
  | { readonly type: "bool"; readonly value: boolean }
  | { readonly type: "Decimal"; readonly value: string }
  | { readonly type: "None" }
  | {
      readonly type: "list" | "tuple" | "set";
      readonly items: readonly PythonValue[];
    }
  | {
      readonly type: "dict";
      readonly entries: readonly (readonly [PythonValue, PythonValue])[];
    };

/** What each of Python's one-character string escapes gives. */
const ESCAPES = new Map([
  ["\n", ""],
  ["\\", "\\"],
  ["'", "'"],
  ['"', '"'],
  ["a", "\u0007"],
  ["b", "\b"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["v", "\v"],
]);
const ESCAPE_RE =
  /\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|([0-7]{1,3})|([\s\S]))/gu;

/** A Python string's body with its escapes read; any other keeps its backslash. */
const pythonString = (body: string) =>
  body.replace(
    ESCAPE_RE,
    (escape, hex2?: string, hex4?: string, hex8?: string, octal?: string) => {
      const hex = hex2 ?? hex4 ?? hex8;
      if (hex !== undefined) return String.fromCodePoint(parseInt(hex, 16));
      if (octal !== undefined) return String.fromCodePoint(parseInt(octal, 8));
      return ESCAPES.get(escape.slice(1)) ?? escape;
    },
  );

const ONE = BigInt(1);
const TWO = BigInt(2);
const TEN = BigInt(10);
const NUMERIC = new Set(["int", "float", "bool", "Decimal"]);

/** A finite number's exact value as a fraction; `undefined` otherwise. */
function fraction(value: PythonValue): [bigint, bigint] | undefined {
  switch (value.type) {
    case "bool":
      return [BigInt(value.value ? 1 : 0), ONE];
    case "int":
      return [value.value, ONE];
    case "Decimal": {
      const match = /^(-?\d+)(?:\.(\d+))?$/u.exec(value.value);
      if (match === null) return undefined;
      const places = match[2] ?? "";
      return [BigInt(match[1]! + places), TEN ** BigInt(places.length)];
    }
    case "float": {
      if (!Number.isFinite(value.value)) return undefined;
      // Doubling a float is exact; it is a whole number within 1074 of them.
      let whole = value.value;
      let denominator = ONE;
      while (!Number.isInteger(whole)) {
        whole *= 2;
        denominator *= TWO;
      }
      return [BigInt(whole), denominator];
    }
    default:
      return undefined;
  }
}

/**
 * Python's `==` between two values a set or a dict key can hold: numbers by
 * their exact value across `int`, `float`, `bool` and `Decimal`, so `1`,
 * `1.0`, `True` and `Decimal('1')` are one value and `Decimal('0.1')` is not
 * the float `0.1`; a string never equals a number.
 */
export function pythonEquals(a: PythonValue, b: PythonValue): boolean {
  if (NUMERIC.has(a.type) || NUMERIC.has(b.type)) {
    if (!NUMERIC.has(a.type) || !NUMERIC.has(b.type)) return false;
    const x = fraction(a);
    const y = fraction(b);
    if (x === undefined || y === undefined) {
      // An infinite float equals only itself.
      return a.type === "float" && b.type === "float" && a.value === b.value;
    }
    return x[0] * y[1] === y[0] * x[1];
  }
  if (a.type === "str" && b.type === "str") return a.value === b.value;
  if (a.type === "None" && b.type === "None") return true;
  if (a.type === "tuple" && b.type === "tuple") {
    return (
      a.items.length === b.items.length &&
      a.items.every((item, at) => pythonEquals(item, b.items[at]!))
    );
  }
  return false;
}

/** Whether Python can hash it: a set item or a dict key. */
const hashable = (value: PythonValue): boolean =>
  value.type === "tuple"
    ? value.items.every(hashable)
    : value.type !== "list" && value.type !== "set" && value.type !== "dict";

/**
 * A text equal values share, as they share Python's hash: a number's is the
 * float nearest it, which equal numbers of any type round to alike.
 */
function bucket(value: PythonValue): string {
  if (value.type === "str") return `s${value.value}`;
  if (value.type === "tuple") return `t${value.items.map(bucket).join("\0")}`;
  return "value" in value ? `n${Number(value.value)}` : value.type;
}

/**
 * Hashable values held once each, in the order first seen: a Python set, or
 * a dict's keys. A value equal to one held is the same item.
 */
export class PythonSet {
  readonly items: PythonValue[] = [];
  private readonly buckets = new Map<string, number[]>();

  /** The set of `items`, or `undefined` when Python cannot hash one. */
  static of(items: readonly PythonValue[]): PythonSet | undefined {
    const set = new PythonSet();
    return items.every((item) => set.add(item) !== -1) ? set : undefined;
  }

  /** Where `value` sits, or -1 when it is not held. */
  indexOf(value: PythonValue): number {
    const held = this.buckets.get(bucket(value)) ?? [];
    return held.find((at) => pythonEquals(this.items[at]!, value)) ?? -1;
  }

  /** Where `value` sits once added; -1 when Python cannot hash it. */
  add(value: PythonValue): number {
    if (!hashable(value)) return -1;
    const at = this.indexOf(value);
    if (at !== -1) return at;
    const key = bucket(value);
    const held = this.buckets.get(key) ?? [];
    this.buckets.set(key, held);
    held.push(this.items.length);
    return this.items.push(value) - 1;
  }
}

/** Python's `repr` of a float: its shortest digits, an exponent past 1e16. */
function floatRepr(value: number): string {
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  const [digits, power] = value.toExponential().split("e") as [string, string];
  const exponent = Number(power);
  if (exponent < -4 || exponent >= 16) {
    const size = String(Math.abs(exponent)).padStart(2, "0");
    return `${digits}e${exponent < 0 ? "-" : "+"}${size}`;
  }
  const fixed = Object.is(value, -0) ? "-0" : String(value);
  return Number.isInteger(value) ? `${fixed}.0` : fixed;
}

/**
 * Python's `repr` of a string: double quotes when it holds an apostrophe and
 * no double quote, `\\n`/`\\r`/`\\t` escapes, and `\\x`/`\\u`/`\\U` escapes for
 * the characters Python calls non-printable (anything outside the Unicode
 * letter, mark, number, punctuation and symbol categories, plus separators
 * other than the plain space).
 */
export function pythonStringRepr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  let escaped = "";
  for (const char of text) {
    if (char === "\\") escaped += "\\\\";
    else if (char === quote) escaped += `\\${quote}`;
    else if (char === "\n") escaped += "\\n";
    else if (char === "\r") escaped += "\\r";
    else if (char === "\t") escaped += "\\t";
    else if (/^[\p{L}\p{M}\p{N}\p{P}\p{S} ]$/u.test(char)) escaped += char;
    else {
      const point = char.codePointAt(0)!;
      escaped +=
        point <= 0xff
          ? `\\x${point.toString(16).padStart(2, "0")}`
          : point <= 0xffff
            ? `\\u${point.toString(16).padStart(4, "0")}`
            : `\\U${point.toString(16).padStart(8, "0")}`;
    }
  }
  return `${quote}${escaped}${quote}`;
}

/** Python's `repr`, which a container gives each of its items. */
function pythonRepr(value: PythonValue): string {
  const all = (items: readonly PythonValue[]) =>
    items.map(pythonRepr).join(", ");
  switch (value.type) {
    case "str":
      return pythonStringRepr(value.value);
    case "list":
      return `[${all(value.items)}]`;
    case "tuple":
      return `(${all(value.items)}${value.items.length === 1 ? "," : ""})`;
    case "set":
      return value.items.length === 0 ? "set()" : `{${all(value.items)}}`;
    case "dict":
      return `{${value.entries
        .map(([key, item]) => `${pythonRepr(key)}: ${pythonRepr(item)}`)
        .join(", ")}}`;
    default:
      return pythonStr(value);
  }
}

/** Python's `str`, as `format` writes a value into a message. */
export function pythonStr(value: PythonValue): string {
  switch (value.type) {
    case "str":
    case "Decimal":
      return value.value;
    case "int":
      return value.value.toString();
    case "bool":
      return value.value ? "True" : "False";
    case "None":
      return "None";
    case "float":
      return floatRepr(value.value);
    default:
      return pythonRepr(value);
  }
}

/** Space between tokens: blanks, line breaks, comments, continued lines. */
const SPACE = /(?:[ \t\r\n\f]|#[^\n]*|\\\r?\n)*/uy;
/** A string's prefix and opening quote; `b` and `f` read as names. */
const STRING_START = /([rRuU]?)('''|"""|'|")/uy;
const DIGITS = String.raw`\d(?:_?\d)*`;
const NUMBER = new RegExp(
  String.raw`0[xX](?:_?[\da-fA-F])+|0[oO](?:_?[0-7])+|0[bB](?:_?[01])+|(?:(?:${DIGITS})?\.${DIGITS}|${DIGITS}\.?)(?:[eE][+-]?${DIGITS})?`,
  "uy",
);
const NAME = /[A-Za-z_]\w*/uy;
const CONSTANTS = new Map<string, PythonValue>([
  ["None", { type: "None" }],
  ["True", { type: "bool", value: true }],
  ["False", { type: "bool", value: false }],
]);

class Unreadable extends Error {}

/**
 * A plugin's config as the Python literal the plugin reads it as with
 * `eval`: strings in either quote, raw or triple-quoted, with Python's escapes
 * and adjacent ones joined; `None`, `True`, `False`; numbers, signed or not;
 * lists, tuples, sets and dicts, trailing commas and comments included, which
 * a dict written one key per line usually has (w31-routine/237). `undefined` when it
 * does not read, or Python's `eval` would raise: a dict key or set item it
 * cannot hash. Arithmetic, names, bytes, f-strings and complex numbers are
 * not read.
 */
export function readPythonLiteral(text: string): PythonValue | undefined {
  let at = 0;
  const sticky = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    if (match !== null) at = pattern.lastIndex;
    return match;
  };
  const fail = (): never => {
    throw new Unreadable();
  };
  const take = (token: string) => {
    sticky(SPACE);
    if (text[at] !== token) return false;
    at += 1;
    return true;
  };
  const expect = (token: string) => {
    if (!take(token)) fail();
  };

  const string = (): string | undefined => {
    sticky(SPACE);
    const start = sticky(STRING_START);
    if (start === null) return undefined;
    const raw = /[rR]/u.test(start[1]!);
    const quote = start[2]!;
    let end = at;
    while (!text.startsWith(quote, end)) {
      if (end >= text.length || (quote.length === 1 && text[end] === "\n")) {
        fail();
      }
      end += text[end] === "\\" ? 2 : 1;
    }
    const body = text.slice(at, end);
    at = end + quote.length;
    return raw ? body : pythonString(body);
  };

  const number = (): PythonValue | undefined => {
    const match = sticky(NUMBER);
    if (match === null) return undefined;
    // A number runs into no name: `1j`, `1_`, `0x1g` do not read.
    if (/[\w.]/u.test(text[at] ?? "")) fail();
    const written = match[0].replace(/_/gu, "");
    if (/^0[xob]/iu.test(written))
      return { type: "int", value: BigInt(written) };
    if (/[.eE]/u.test(written))
      return { type: "float", value: Number(written) };
    // A decimal int has no leading zero, unless it is all zeros.
    if (/^0+[1-9]/u.test(written)) fail();
    return { type: "int", value: BigInt(written) };
  };

  const sequence = (close: string): PythonValue[] => {
    const items: PythonValue[] = [];
    while (!take(close)) {
      items.push(value());
      if (!take(",")) {
        expect(close);
        break;
      }
    }
    return items;
  };

  const braces = (): PythonValue => {
    if (take("}")) return { type: "dict", entries: [] };
    const keys = new PythonSet();
    const first = value();
    if (!take(":")) {
      if (keys.add(first) === -1) fail();
      if (take(",")) {
        for (const item of sequence("}")) if (keys.add(item) === -1) fail();
      } else {
        expect("}");
      }
      return { type: "set", items: keys.items };
    }
    // A repeated key keeps its place and takes the later value.
    const values: PythonValue[] = [];
    const put = (key: PythonValue, item: PythonValue) => {
      const index = keys.add(key);
      if (index === -1) fail();
      values[index] = item;
    };
    put(first, value());
    // Each further pair follows a comma, which may also end the dict.
    let closed = false;
    while (!closed && take(",")) {
      closed = take("}");
      if (closed) break;
      const key = value();
      expect(":");
      put(key, value());
    }
    if (!closed) expect("}");
    return {
      type: "dict",
      entries: keys.items.map((key, index) => [key, values[index]!] as const),
    };
  };

  const value = (): PythonValue => {
    const first = string();
    if (first !== undefined) {
      let joined = first;
      for (let next = string(); next !== undefined; next = string()) {
        joined += next;
      }
      return { type: "str", value: joined };
    }
    const sign = text[at];
    if (sign === "-" || sign === "+") {
      at += 1;
      sticky(SPACE);
      const operand = value();
      const negate = sign === "-";
      if (operand.type === "float") {
        return {
          type: "float",
          value: negate ? -operand.value : operand.value,
        };
      }
      if (operand.type !== "int" && operand.type !== "bool") return fail();
      const whole =
        operand.type === "int" ? operand.value : BigInt(Number(operand.value));
      return { type: "int", value: negate ? -whole : whole };
    }
    if (take("[")) return { type: "list", items: sequence("]") };
    if (take("{")) return braces();
    if (take("(")) {
      if (take(")")) return { type: "tuple", items: [] };
      const inner = value();
      if (take(")")) return inner;
      expect(",");
      return { type: "tuple", items: [inner, ...sequence(")")] };
    }
    const read = number();
    if (read !== undefined) return read;
    const name = sticky(NAME);
    return (name && CONSTANTS.get(name[0])) || fail();
  };

  try {
    const read = value();
    sticky(SPACE);
    return at === text.length ? read : undefined;
  } catch {
    // Unreadable, an escape past the last code point, or nested too deep.
    return undefined;
  }
}
