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

/** A Python literal's text outside its strings, as JSON. */
const asJson = (code: string) =>
  code
    .replace(/\bNone\b/gu, "null")
    .replace(/\bTrue\b/gu, "true")
    .replace(/\bFalse\b/gu, "false")
    .replace(/\(/gu, "[")
    .replace(/\)/gu, "]")
    .replace(/,(\s*[\]}])/gu, "$1");

/**
 * A plugin's config as the Python literal the plugin reads it as with
 * `eval`: strings in either quote with Python's escapes, `None`, `True`,
 * `False`, tuples as lists, and trailing commas, which a dict written one key
 * per line usually has (w31/237). `undefined` when it does not read.
 */
export function readPythonLiteral(text: string): unknown {
  let json = "";
  let code = "";
  try {
    for (let at = 0; at < text.length; at += 1) {
      const quote = text[at]!;
      if (quote !== "'" && quote !== '"') {
        code += quote;
        continue;
      }
      let end = at + 1;
      while (end < text.length && text[end] !== quote) {
        end += text[end] === "\\" ? 2 : 1;
      }
      if (end >= text.length) return undefined;
      const body = pythonString(text.slice(at + 1, end));
      json += asJson(code) + JSON.stringify(body);
      code = "";
      at = end;
    }
    return JSON.parse(json + asJson(code));
  } catch {
    // Not JSON once rewritten, or an escape past the last code point.
    return undefined;
  }
}

/** Whether a read literal is a dict. */
export const isDict = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
