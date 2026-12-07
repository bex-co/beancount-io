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
