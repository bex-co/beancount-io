import { ARGUMENT_LIMITS } from "@/shared/argument-limits";
import { ECHO_MAX, echoValue } from "@/shared/errors/bound-echoes";
import { BadUserInputError } from "@/shared/errors/domain-errors";

/**
 * The boundary guard for a whole argument tree (w23-routine/m22, w23-routine/m23). Run before
 * schema validation so no parameter, nested or new, reaches a service holding
 * a value the stores cannot take: U+0000, a lone surrogate (not valid UTF-8),
 * a string, array or nesting past {@link ARGUMENT_LIMITS}. Each is
 * `BAD_USER_INPUT` naming the path; nothing is stripped or truncated.
 * `exempt` names the schema paths whose text is stored verbatim as file
 * content (`files[].content`): they may hold U+0000 and a longer string, but
 * never a lone surrogate.
 */
export function assertNoNulDeep(
  value: unknown,
  exempt: ReadonlySet<string> = new Set(),
  path = "",
  depth = 0,
) {
  assertTree(value, exempt, path, path, depth);
}

/**
 * The walk carries two spellings of where it is. `schemaPath` reads every
 * array member as `[]`, the form `exempt` is keyed by. `path` names the member
 * by its index (`entries.2.entry.content`), as a schema refusal does, so a
 * refusal inside a batch says which member to fix (w31-routine/420).
 */
function assertTree(
  value: unknown,
  exempt: ReadonlySet<string>,
  schemaPath: string,
  path: string,
  depth: number,
) {
  const name = path || "arguments";
  if (typeof value === "string") {
    const isFileText = exempt.has(schemaPath);
    const limit = isFileText
      ? ARGUMENT_LIMITS.maxFileTextLength
      : ARGUMENT_LIMITS.maxStringLength;
    assertMaxLength(value, limit, name);
    if (!isFileText) assertNoNul(value, name);
    assertWellFormed(value, name);
    return;
  }
  if (value === null || typeof value !== "object") return;
  if (depth >= ARGUMENT_LIMITS.maxDepth) {
    throw new BadUserInputError(
      `${name} is nested more than ${ARGUMENT_LIMITS.maxDepth} levels deep`,
      name,
    );
  }
  if (Array.isArray(value)) {
    if (value.length > ARGUMENT_LIMITS.maxArrayLength) {
      throw new BadUserInputError(
        `${name} must have at most ${ARGUMENT_LIMITS.maxArrayLength} members (received ${value.length})`,
        name,
      );
    }
    for (const [index, item] of value.entries()) {
      assertTree(
        item,
        exempt,
        `${schemaPath}[]`,
        member(path, index),
        depth + 1,
      );
    }
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    // A key is text too; it reaches the same stores.
    assertMaxLength(key, ARGUMENT_LIMITS.maxStringLength, name);
    assertNoNul(key, name);
    assertWellFormed(key, name);
    assertTree(
      item,
      exempt,
      member(schemaPath, key),
      member(path, boundedPathKey(key)),
      depth + 1,
    );
  }
}

function assertMaxLength(value: string, limit: number, field: string) {
  // Characters (code points), as the refusal names them and the MCP guide
  // states the figures: a UTF-16 length within the limit holds at most that
  // many characters, so only an overlong text needs counting.
  if (value.length <= limit) return;
  const received = [...value].length;
  if (received > limit) {
    throw new BadUserInputError(
      `${field} must be at most ${limit} characters (received ${received})`,
      field,
    );
  }
}

/**
 * Bound an object key before placing it in a refusal path. `DomainError`
 * applies `boundEchoes`, which cuts long non-space runs, but a valid key up to
 * 1 MiB holding spaces would otherwise echo in full inside a child's refusal
 * path (w31-routine/596).
 */
function boundedPathKey(key: string): string {
  if (key.length <= ECHO_MAX) return key;
  let prefix = "";
  let count = 0;
  for (const char of key) {
    count += 1;
    if (count > ECHO_MAX) return echoValue(`${prefix}${char}`);
    prefix += char;
  }
  return key;
}

function member(path: string, key: string | number): string {
  return path ? `${path}.${key}` : String(key);
}

/** A lone surrogate cannot be encoded as UTF-8; the encoder would swap it for U+FFFD. */
function assertWellFormed(value: string, field: string) {
  if (!value.isWellFormed()) {
    throw new BadUserInputError(
      `${field} must be well-formed Unicode text (it contains an unpaired surrogate)`,
      field,
    );
  }
}

/**
 * The git host cannot store U+0000 in its text columns and answers a 5xx for
 * one, which the gateway reports as an outage or an internal fault. A free-text
 * parameter forwarded to it is refused here instead, on every surface; the
 * byte is never stripped silently (w23-routine/210).
 */
export function assertNoNul(value: string | null | undefined, field: string) {
  if (value?.includes("\u0000")) {
    throw new BadUserInputError(
      `${field} must not contain a NUL (U+0000) character`,
      field,
    );
  }
}
