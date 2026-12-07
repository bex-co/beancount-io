import type { DirectiveJson, QueryResult } from "@rustledger/wasm";
import {
  latestFirst,
  lower,
  type Own,
  type Query,
  selectScopes,
  subqueryOf,
} from "./bql-select-scopes";
import { type Token, tokenize } from "./bql-tokens";
import { TABLE_COLUMNS } from "./quoted-column-guard";
import { capped } from "./star-columns";

/**
 * A call whose string, built on one row, could pass what a worker holds
 * (w31-routine/386).
 *
 * rustledger 0.24.0 builds a call's whole string before it returns it, and
 * running out of memory traps the instance (`unreachable`). Four functions
 * build a string longer than their longest argument:
 *
 * - `subst(pattern, replacement, text)` writes the replacement for each
 *   match, and a pattern that matches the empty string matches before every
 *   character and at the end: `(text + 1) × (replacement + 1) - 1` bytes at
 *   most. A `$0` or `$1` in the replacement copies a match, which is no
 *   longer than the text, and nested calls multiply again. In process,
 *   `SELECT subst('', '<40,000 × x>', '<40,000 × y>') LIMIT 1`, an 80 KB
 *   query, built about 1.6 GB and trapped the instance in under a second on a
 *   two-posting ledger; thirty nested `subst('.+', '$0$0', …)` around
 *   `narration`, 654 bytes, trapped it after 12 s and 3.5 GB.
 * - `upper()` and `lower()` map a character to up to three (`ΐ`, two bytes,
 *   becomes six).
 * - `joinstr()` writes all of its arguments with `, ` between them, and an
 *   inventory, a position or an entry as its text.
 *
 * Every other function returns at most its longest argument, a value the
 * ledger holds (`meta()`, `getitem()`, `findfirst()`), or a short scalar
 * (`str()` of a number, an amount or a date). `+` adds numbers only, and
 * BQL has no other operator that joins strings.
 *
 * So the bytes a call can build follow from its arguments: a literal is its
 * own bytes, a nested call what it can build, and a column, or anything else
 * read from the ledger, the longest such value (`ValueWidths`). A
 * `FROM (SELECT …)` column is as long as its SELECT's longest item. A query
 * with a call that can build more than {@link MAX_CALL_BYTES} is refused
 * before the engine reads it: on the request thread with each ledger value
 * at {@link VALUE_BYTES} (`bqlComplexityRefusal`), and in the worker, on
 * each text it hands the engine, with the longest values this ledger holds
 * (`queryAsStock`). The strings a query's calls build are also part of its
 * work on each row (`row-work.ts`).
 */

/**
 * Most bytes one call may build on one row: the engine builds 16 MiB in
 * about 10 ms in process, and a query rarely needs a cell a thousandth as
 * long.
 */
export const MAX_CALL_BYTES = 16_777_216;

/**
 * What a ledger value counts as where the ledger is not read: an account
 * name, a payee or a narration.
 */
export const VALUE_BYTES = 64;

/**
 * The longest values a ledger gives a call: `text`, a string, set or scalar
 * column or function; `held`, the text `joinstr()` writes for an inventory,
 * a position or an entry.
 */
export type ValueWidths = { text: number; held: number };

const NOMINAL: ValueWidths = { text: VALUE_BYTES, held: VALUE_BYTES };

/** The functions whose string can outgrow their longest argument. */
const BUILDERS: ReadonlySet<string> = new Set([
  "subst",
  "upper",
  "lower",
  "joinstr",
]);

/** Whether `query` calls one of {@link BUILDERS}. */
const BUILDER_CALL = /\b(?:subst|upper|lower|joinstr)\s*\(/i;

export function buildsStrings(query: string): boolean {
  return BUILDER_CALL.test(query);
}

/** Columns whose value is not a string, set or scalar. */
const HELD_COLUMNS: ReadonlySet<string> = new Set([
  "account_balance",
  "amount",
  "balance",
  "cost",
  "discrepancy",
  "entry",
  "meta",
  "position",
  "price",
  "tolerance",
  "units",
  "weight",
]);

/** The columns of the engine's tables that hold a string, set or scalar. */
const TEXT_COLUMNS: ReadonlySet<string> = new Set(
  [...TABLE_COLUMNS.values()]
    .flatMap((columns) => [...columns])
    .filter((column) => !HELD_COLUMNS.has(column)),
);

/** Functions that can return an inventory, a position, an amount or an object. */
const HELD_FUNCTIONS: ReadonlySet<string> = new Set([
  "abs",
  "coalesce",
  "convert",
  "cost",
  "filter_currency",
  "first",
  "getitem",
  "last",
  "max",
  "min",
  "neg",
  "only",
  "possign",
  "sum",
  "units",
  "value",
  "weight",
]);

/** A value's bytes at most, and whether it is a string, set or scalar. */
type Value = { bytes: number; text: boolean };

const EMPTY: Value = { bytes: 0, text: true };

/** A call of {@link BUILDERS}: its name, where it starts, what it can build. */
type BuiltCall = { name: string; start: number; bytes: number };

/**
 * The bytes each call of {@link BUILDERS} in a query's `significant` tokens
 * can build on one row, each SELECT's included, and the first call past
 * {@link MAX_CALL_BYTES}: of nested calls, the innermost.
 */
export function stringCalls(
  significant: Token[],
  widths: ValueWidths = NOMINAL,
): Sink {
  const sink: Sink = { outputs: [], past: undefined };
  const scopes = selectScopes(significant);
  const query: Query = { scopes, significant };
  const owned = new Set<Token>();
  // A subquery starts after the SELECT that reads it, so in this order the
  // widths of its items are known before its reader's columns are read.
  const itemsOf = new Map<Own[], ValueWidths>();
  for (const own of latestFirst(scopes)) {
    const inner = subqueryOf(query, own);
    const read = inner === undefined ? undefined : itemsOf.get(inner);
    const columns =
      read === undefined
        ? widths
        : {
            text: Math.max(widths.text, read.text),
            held: Math.max(widths.held, read.held),
          };
    const tokens = own.map(({ token }) => token);
    for (const token of tokens) owned.add(token);
    itemsOf.set(
      own,
      readCalls(tokens, (at) => own[at]?.clause === "select", columns, sink),
    );
  }
  // A BALANCES, JOURNAL or PRINT statement's own expressions.
  readCalls(
    significant.filter((token) => !owned.has(token)),
    () => false,
    widths,
    sink,
  );
  return sink;
}

type Sink = { outputs: number[]; past: BuiltCall | undefined };

/** A call's or a parenthesis's arguments read so far. */
type Frame = {
  name: string | undefined;
  start: number;
  args: Value[];
  /** The argument being read: its widest operand. */
  arg: Value | undefined;
};

/**
 * Reads the calls in `tokens`, one SELECT's or a statement's, in one pass:
 * each `(` opens a frame, each `,` ends an argument, each `)` works out what
 * the call can build from its arguments. Operators join no strings, so an
 * argument is as long as its longest operand. Returns the widths of the
 * values the SELECT list builds, where `inList` tells its tokens.
 */
function readCalls(
  tokens: readonly Token[],
  inList: (at: number) => boolean,
  widths: ValueWidths,
  sink: Sink,
): ValueWidths {
  const items = { ...widths };
  const stack: Frame[] = [
    { name: undefined, start: 0, args: [], arg: undefined },
  ];
  // Two literals with nothing between them are one to the engine: it reads
  // `'it''s'` as the five characters `it''s`.
  let literal = 0;
  let literalEnd = -1;
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at] as Token;
    let value: Value;
    if (token.kind === "string") {
      const bytes = Buffer.byteLength(token.text) - 2;
      literal = token.start === literalEnd ? literal + bytes + 2 : bytes;
      literalEnd = token.end;
      value = { bytes: literal, text: true };
    } else if (token.text === "(") {
      const previous = tokens[at - 1];
      const name = previous?.kind === "word" ? lower(previous) : undefined;
      stack.push({
        name,
        start: name === undefined ? token.start : (previous as Token).start,
        args: [],
        arg: undefined,
      });
      continue;
    } else if (token.text === ",") {
      const frame = stack[stack.length - 1] as Frame;
      if (stack.length > 1) {
        frame.args.push(frame.arg ?? EMPTY);
        frame.arg = undefined;
      }
      continue;
    } else if (token.text === ")") {
      // A `)` past every `(` is the engine's syntax error to report.
      if (stack.length === 1) continue;
      const frame = stack.pop() as Frame;
      if (frame.arg !== undefined || frame.args.length > 0) {
        frame.args.push(frame.arg ?? EMPTY);
      }
      value =
        frame.name === undefined
          ? frame.args.reduce(wider, EMPTY)
          : called(frame.name, frame.args, widths);
      if (frame.name !== undefined && BUILDERS.has(frame.name)) {
        sink.outputs.push(value.bytes);
        if (value.bytes > MAX_CALL_BYTES && sink.past === undefined) {
          sink.past = {
            name: frame.name,
            start: frame.start,
            bytes: value.bytes,
          };
        }
      }
    } else if (token.kind === "word") {
      // A function's name: its `(` reads the call.
      if (tokens[at + 1]?.text === "(") continue;
      const word = lower(token);
      // A name read from the ledger is as long as the ledger's values; one
      // it cannot place may be anything a subquery hands on.
      value =
        word === "null" || word === "true" || word === "false"
          ? { bytes: word.length, text: true }
          : TEXT_COLUMNS.has(word)
            ? { bytes: widths.text, text: true }
            : { bytes: Math.max(widths.text, widths.held), text: false };
      const frame = stack[stack.length - 1] as Frame;
      frame.arg = wider(frame.arg ?? EMPTY, value);
      continue;
    } else if (/^\d/.test(token.text)) {
      value = { bytes: token.text.length, text: true };
    } else {
      continue;
    }
    const frame = stack[stack.length - 1] as Frame;
    frame.arg = wider(frame.arg ?? EMPTY, value);
    // An item the SELECT builds: a column of the SELECT that reads it.
    if (stack.length === 1 && inList(at)) {
      if (value.text) items.text = Math.max(items.text, value.bytes);
      else items.held = Math.max(items.held, value.bytes);
    }
  }
  return items;
}

function wider(a: Value, b: Value): Value {
  return { bytes: Math.max(a.bytes, b.bytes), text: a.text && b.text };
}

/** What the call `name` can build from `args`. */
function called(name: string, args: Value[], widths: ValueWidths): Value {
  const [first, second, third] = args;
  if (name === "subst" && third !== undefined && args.length === 3) {
    const replacement = (second as Value).bytes;
    return {
      bytes: capped((third.bytes + 1) * (replacement + 1) - 1),
      text: true,
    };
  }
  if ((name === "upper" || name === "lower") && args.length === 1) {
    return { bytes: capped(3 * (first as Value).bytes), text: true };
  }
  if (name === "joinstr") {
    let bytes = 2 * Math.max(0, args.length - 1);
    for (const arg of args) {
      bytes += arg.text ? arg.bytes : Math.max(arg.bytes, widths.held);
    }
    return { bytes: capped(bytes), text: true };
  }
  // At most its longest argument (`account_sortkey()` adds two bytes), a
  // value the ledger holds, or a short scalar.
  let longest = 0;
  for (const arg of args) longest = Math.max(longest, arg.bytes);
  return {
    bytes: Math.max(capped(longest + 2), widths.text),
    text: !HELD_FUNCTIONS.has(name),
  };
}

/**
 * The punctuation `joinstr()` writes around each lot of an inventory beyond
 * the text of its units and cost (`10 HOOL {500 USD, 2026-01-02, "lot"}`).
 */
const LOT_MARKS = 16;

/**
 * What one value's text may add to the strings of its directive's fields:
 * an entry's field names and marks when `joinstr()` writes it, a
 * description's ` | `, a padding entry's narration.
 */
const TEXT_SLACK = 256;

/**
 * The longest values a ledger gives a call, from its `directives` and the
 * `paths` of its files (`filename`, `location`). A string, set or scalar is
 * at most every string of one directive, its field names and the marks
 * between them included. An inventory holds a lot for each posting at cost,
 * and one position for each other currency.
 */
export function ledgerValueWidths(
  directives: readonly DirectiveJson[],
  paths: readonly string[],
): ValueWidths {
  let text = 0;
  let lots = 0;
  const currencies = new Set<string>();
  for (const directive of directives) {
    text = Math.max(text, textBytes(directive));
    if (directive.type !== "transaction") continue;
    for (const posting of directive.postings) {
      if (posting.units !== undefined) currencies.add(posting.units.currency);
      if (posting.cost !== undefined) {
        lots = capped(
          lots + textBytes(posting.units) + textBytes(posting.cost) + LOT_MARKS,
        );
      }
    }
  }
  for (const path of paths) text = Math.max(text, Buffer.byteLength(path));
  text = Math.max(VALUE_BYTES, capped(text + TEXT_SLACK));
  return {
    text,
    held: Math.max(text, capped(lots + currencies.size * VALUE_BYTES)),
  };
}

/** The bytes of every string and number in `value`, and of its field names. */
function textBytes(value: unknown): number {
  if (typeof value === "string") return Buffer.byteLength(value) + 2;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value).length + 2;
  }
  if (value === null || typeof value !== "object") return 0;
  let bytes = 0;
  if (Array.isArray(value)) {
    for (const item of value) bytes += textBytes(item);
    return bytes;
  }
  for (const [key, item] of Object.entries(value)) {
    bytes += Buffer.byteLength(key) + 4 + textBytes(item);
  }
  return bytes;
}

/**
 * The user-facing refusal of a query with a call that can build more than
 * {@link MAX_CALL_BYTES}: with each ledger value at {@link VALUE_BYTES},
 * then, where the worker can read them, at the longest this ledger holds.
 */
export function stringOutputRefusal(
  query: string,
  ledgerWidths?: () => ValueWidths,
): string | undefined {
  if (!buildsStrings(query)) return undefined;
  // An unterminated literal is a syntax error the engine reports before it
  // builds a string.
  const tokens = tokenize(query);
  if (tokens === undefined) return undefined;
  const significant = tokens.filter((token) => token.kind !== "space");
  let widths = NOMINAL;
  let { past } = stringCalls(significant, widths);
  if (past === undefined && ledgerWidths !== undefined) {
    // Only a query that would pass with short values reads the ledger's.
    const longest = ledgerWidths();
    if (longest.text > widths.text || longest.held > widths.held) {
      widths = {
        text: Math.max(widths.text, longest.text),
        held: Math.max(widths.held, longest.held),
      };
      past = stringCalls(significant, widths).past;
    }
  }
  if (past === undefined) return undefined;
  const read =
    widths === NOMINAL
      ? `a column or other value read from the ledger as ${count(VALUE_BYTES)} bytes`
      : `a column or other value read from the ledger as the longest this ledger holds, ${count(widths.text)} bytes (${count(widths.held)} for an inventory, position or entry joinstr() writes out)`;
  return `Query refused: its ${past.name}() at position ${past.start} can build a string of up to ${count(past.bytes)} bytes on each row, more than the limit of ${count(MAX_CALL_BYTES)}. subst(pattern, replacement, text) can write its replacement before every character of its text, (text + 1) × (replacement + 1) bytes, upper() and lower() three bytes for each one, and joinstr() all of its arguments; a literal counts as its bytes, a nested call as what it can build, and ${read}. ${HINT}`;
}

/** {@link stringOutputRefusal} as the query error the engine path returns. */
export function stringOutputError(
  query: string,
  ledgerWidths: () => ValueWidths,
): QueryResult | undefined {
  const message = stringOutputRefusal(query, ledgerWidths);
  if (message === undefined) return undefined;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint: HINT,
        file: null,
        line: null,
        column: null,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ],
  };
}

const HINT =
  "Shorten the replacement or the text it is written into, nest fewer string calls, or build the string outside the query.";

function count(n: number): string {
  return n.toLocaleString("en-US");
}
