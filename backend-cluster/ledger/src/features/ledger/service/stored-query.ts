import type { DirectiveJson } from "@rustledger/wasm";
import { BadUserInputError } from "@/shared/errors";

export function readStoredQueryCommand(
  query: string,
): { name?: string } | undefined {
  const command = /^\s*\.?run(?=\s|;?\s*$)/i.exec(query);
  if (!command) return;

  const tail = query.slice(command[0].length).trimStart();
  let end = tail.length;
  while (end > 0 && /[; \t\r\n]/.test(tail[end - 1])) end--;
  const argument = tail.slice(0, end);
  if (!argument) return {};

  // Fava uses shlex: single quotes are literal, double quotes escape the
  // quote and backslash, and an unquoted backslash escapes the next character.
  let name = "";
  let quote: '"' | "'" | undefined;
  for (let index = 0; index < argument.length; index++) {
    const character = argument[index];
    if (character === quote) {
      quote = undefined;
    } else if (
      quote === undefined &&
      (character === '"' || character === "'")
    ) {
      quote = character;
    } else if (quote === undefined && /[ \t\r\n]/.test(character)) {
      throw new BadUserInputError(
        "run accepts one stored query name.",
        "query",
      );
    } else if (character === "\\" && quote !== "'") {
      const next = argument[index + 1];
      if (next === undefined) {
        throw new BadUserInputError(
          "Complete the escape in the stored query name.",
          "query",
        );
      }
      if (quote === undefined || next === quote || next === "\\") {
        name += next;
        index++;
      } else {
        name += character;
      }
    } else {
      name += character;
    }
  }
  if (quote !== undefined) {
    throw new BadUserInputError(
      "Close the quote in the stored query name.",
      "query",
    );
  }
  return { name };
}

export function resolveStoredQuery(
  name: string | undefined,
  directives: readonly DirectiveJson[],
): string {
  if (name === undefined) {
    const names = new Set<string>();
    for (const directive of directives) {
      if (directive.type === "query") names.add(JSON.stringify(directive.name));
    }
    const message = names.size
      ? `run needs a stored query name: ${[...names].join(", ")}`
      : "This ledger has no stored queries.";
    throw new BadUserInputError(message, "query");
  }

  for (const directive of directives) {
    if (directive.type === "query" && directive.name === name) {
      return directive.query_string;
    }
  }
  throw new BadUserInputError(`Query '${name}' not found.`, "query");
}
