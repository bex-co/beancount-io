import type { DirectiveJson, TypedValueJson } from "@rustledger/wasm";

/**
 * What stock's lexer reads each string escape as (`cunescape`): `\n`, `\t`,
 * `\r`, `\f` and `\b` are their control characters, and any other escaped
 * character is itself, so `\"` reads `"`, `\\` reads `\` and `\d` reads `d`.
 */
const ESCAPES = new Map([
  ["n", "\n"],
  ["t", "\t"],
  ["r", "\r"],
  ["f", "\f"],
  ["b", "\b"],
]);

/** A string literal's body, as written between its quotes, as stock reads it. */
export function unescapeStringLiteral(text: string): string {
  return text.replace(
    /\\(.)/gsu,
    (_, next: string) => ESCAPES.get(next) ?? next,
  );
}

/**
 * An option entry's value as Python reads it, for a `fava-option` and a
 * `beancountio-option` alike: `entry.values[1].value if len(entry.values) > 1
 * else ""`, then `undefined` where the parser raises its "not a string"
 * error (`NotAStringOptionError`) because the value is not a `str`. A quoted
 * string and an account are `str` to Beancount; a number, a date, an amount
 * and a bool are not. The engine hands numbers and dates over as text under
 * their own tags (`{type: "int", value: "80"}`, `{type: "number", value:
 * "12.5"}`, `{type: "date", …}`), so the tag decides, not the JavaScript type
 * of the value (w31-routine/427).
 */
export function optionValue(
  entry: Extract<DirectiveJson, { type: "custom" }>,
): string | undefined {
  const value = entry.values?.[1];
  if (value === undefined) return "";
  return value.type === "string" || value.type === "account"
    ? value.value
    : undefined;
}

type StringValue = Extract<TypedValueJson, { type: "string" }>;

const isEscapedString = (value: TypedValueJson): value is StringValue =>
  value.type === "string" && value.value.includes("\\");

/**
 * The engine's `directives` with each `custom` directive's string values read
 * as stock reads them. rustledger 0.24.0 reads the escapes of every other
 * string (a narration, a note, an event, metadata, the custom type), but hands
 * a custom value over as written: `"say \"hi\""` came back `say \"hi\"` and
 * `"C:\\tmp"` came back `C:\\tmp`, and every render escaped them again
 * (w31-routine/262). Each value is read once, straight off the engine's parse.
 */
export function withCustomStringsRead(
  directives: DirectiveJson[],
): DirectiveJson[] {
  return directives.map((directive) =>
    directive.type === "custom" && directive.values?.some(isEscapedString)
      ? {
          ...directive,
          values: directive.values.map((value) =>
            isEscapedString(value)
              ? { ...value, value: unescapeStringLiteral(value.value) }
              : value,
          ),
        }
      : directive,
  );
}
