/**
 * What a log line may say about a failed database query.
 *
 * Drizzle's query error holds the statement and the values bound to it: both
 * are in its message (`Failed query: … params: …`), so in its stack too, and
 * in its fields. The Postgres error in its `cause` can quote a row's values.
 * A line keeps the statement with its placeholders, the call sites, and what
 * Postgres names: the code, the constraint, the table and the column.
 *
 * The shared logger puts every line through {@link dropQueryValues}. The error
 * itself is never changed: callers match on its `cause` and code.
 */
type Fields = Record<string, unknown>;

const FAILED_QUERY = "Failed query: ";
/** What separates the statement from its values, in text or in JSON of it. */
const VALUES = /(?:\s|\\n)params: /;
/** A stack's call site, which ends in a position or a marker in place of one. */
const CALL_SITE = /^ {4}at .+(?::\d+|<anonymous>|native|index \d+)\)?$/;
/** Fields of a Postgres error that quote values: a row, a parameter, a line of input. */
const QUOTING_FIELDS = ["detail", "where", "internalQuery"];

/** Drizzle's query error, or an object its fields were copied to. */
export function isQueryError(fields: Fields): boolean {
  return typeof fields.query === "string" && Array.isArray(fields.params);
}

/** An error Postgres answered with, as `pg` reads it: every field is set. */
export function isPostgresError(fields: Fields): boolean {
  return "severity" in fields && "routine" in fields && "detail" in fields;
}

/**
 * `text` without the values of a failed query it reports. A value can hold any
 * text, so all that follows the statement goes, up to the call sites a stack
 * ends with.
 */
export function withoutBoundValues(text: string): string {
  const start = text.indexOf(FAILED_QUERY);
  if (start === -1) return text;
  const length = text.slice(start).search(VALUES);
  if (length === -1) return text;

  const end = start + length;
  let sites = text.length;
  for (;;) {
    const line = text.lastIndexOf("\n", sites - 1);
    if (line < end || !CALL_SITE.test(text.slice(line + 1, sites))) break;
    sites = line;
  }
  return text.slice(0, end) + text.slice(sites);
}

/**
 * A Postgres error's message without the value it refused, which class 22
 * (data exception) quotes: `invalid input syntax for type uuid: "…"`.
 */
export function postgresMessage(code: unknown, message: string): string {
  return String(code).startsWith("22")
    ? message.replace(/"[\s\S]*"/, '"…"')
    : message;
}

/** An object or array whose fields a line writes; a date and bytes are values. */
function isNested(value: unknown): value is Fields {
  return (
    typeof value === "object" &&
    value !== null &&
    !(value instanceof Date) &&
    !ArrayBuffer.isView(value)
  );
}

/** What JSON writes for an object: its `toJSON()`, when it has one. */
function jsonView(value: Fields): unknown {
  return typeof value.toJSON === "function" ? value.toJSON() : value;
}

/**
 * Whether writing `value` would write a failed query's values. Every line asks
 * this, so the common case allocates nothing: `seen`, which ends a cycle, is
 * made only for an object inside another.
 */
function holdsValues(value: unknown, seen?: Set<object>): boolean {
  if (typeof value === "string") return withoutBoundValues(value) !== value;
  if (!isNested(value)) return false;

  const view = jsonView(value);
  if (!isNested(view)) return holdsValues(view, seen);
  if (isQueryError(view) || isPostgresError(view)) return true;
  for (const child of Array.isArray(view) ? view : Object.values(view)) {
    if (typeof child === "object" && child !== null) {
      seen ??= new Set();
      if (seen.has(child)) continue;
      seen.add(child);
    }
    if (holdsValues(child, seen)) return true;
  }
  return false;
}

/** `value` as JSON would write it, without those; `copies` keeps a cycle a cycle. */
function withoutValues(value: unknown, copies: Map<object, unknown>): unknown {
  if (typeof value === "string") return withoutBoundValues(value);
  if (!isNested(value)) return value;
  if (copies.has(value)) return copies.get(value);

  const view = jsonView(value);
  if (!isNested(view)) return withoutValues(view, copies);
  const copy = (Array.isArray(view) ? [] : {}) as Fields;
  copies.set(value, copy);
  for (const key of Object.keys(view))
    copy[key] = withoutValues(view[key], copies);
  dropValueFields(copy);
  return copy;
}

function dropValueFields(fields: Fields): void {
  if (isQueryError(fields)) delete fields.params;
  if (isPostgresError(fields))
    for (const key of QUOTING_FIELDS) delete fields[key];
}

/**
 * Takes a failed query's values out of a log line's fields, wherever they are:
 * in its text, in an error among its meta, or in the meta itself. It changes
 * the line, never an object the line refers to, and does not throw: a field
 * that cannot be read is replaced, so the rest of the line is still written.
 */
export function dropQueryValues(line: Fields): void {
  for (const key of Object.keys(line)) {
    try {
      const value = line[key];
      if (holdsValues(value)) line[key] = withoutValues(value, new Map());
    } catch {
      line[key] = "[unreadable]";
    }
  }
  dropValueFields(line);
}
