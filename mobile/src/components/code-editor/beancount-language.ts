/**
 * Beancount token rules — the single source for syntax highlighting.
 *
 * code-editor.tsx wires these into a CodeMirror StreamLanguage; the unit-test
 * runner drives the same `tokenizeBeancount` over a tiny line stream, so the
 * tests prove the production rules instead of a parallel classifier. The
 * module is import-free on purpose: the jest-lite runner cannot load the
 * ESM-only @codemirror packages.
 *
 * The stream interface is the subset of CodeMirror's StringStream the rules
 * use; StringStream satisfies it structurally.
 */

export interface BeancountStream {
  eol(): boolean;
  /** CodeMirror's StringStream.next returns `string | void`. */
  next(): string | undefined | void;
  peek(): string | undefined;
  match(pattern: RegExp): boolean | RegExpMatchArray | null;
  eatSpace(): boolean;
}

export type BeancountState = { inStr: boolean };

export function startBeancountState(): BeancountState {
  return { inStr: false };
}

export function copyBeancountState(state: BeancountState): BeancountState {
  return { ...state };
}

/**
 * An account path needs at least two components (`Assets:Cash`). The colon
 * requirement is what keeps a bare `USD` out of this rule so it can fall
 * through to the currency rule below.
 *
 * After its first character a component holds ASCII letters, digits and dashes
 * and, as the ledger reads it, anything outside ASCII: the vowel signs of
 * `हिंदी`, the accent of a decomposed `Cà-phê`, the zero-width joiners of
 * Persian names, `Col·legi`, `Qa²` (w23-routine/573). The ledger is stricter
 * about the root and about how the component after it starts.
 */
const BEYOND_ASCII = "\\u0080-\\u{10ffff}";
const COMPONENT_REST = `[A-Za-z0-9${BEYOND_ASCII}-]*`;
const ACCOUNT_PATTERN = new RegExp(
  "^[\\p{Lu}\\p{Lo}][\\p{L}\\p{Nd}-]*" +
    `:[\\p{Lu}\\p{Lt}\\p{Lo}\\p{Nd}]${COMPONENT_REST}` +
    `(?::[A-Z0-9${BEYOND_ASCII}]${COMPONENT_REST})*`,
  "u",
);

// The lookaheads below keep a colored piece from ending before a mark: left to
// begin the next piece, it has no letter to sit on and gets a dotted circle.

/** Currency code: 2+ chars, uppercase-led (`USD`, `AAPL`, `BTC`, `V.TI`-ish). */
const CURRENCY_PATTERN = /^\p{Lu}[\p{Lu}\p{Nd}.'_-]+(?![\p{L}\p{M}\p{N}])/u;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?!\d)/;
// A metadata key spelled like a directive (`note: "x"`) also matches, because
// `\b` holds before the colon. Telling the two apart needs to know whether the
// word starts a line or sits in an indented body, which these per-token rules
// do not track; the miscolouring is cosmetic and deliberately left.
const DIRECTIVE_PATTERN =
  /^(txn|balance|open|close|pad|note|price|document|custom|option|include|plugin|pushtag|poptag|pushmeta|popmeta|event|query|commodity)\b(?!\p{M})/u;
const FLAG_PATTERN = /^[*!]/;
// The ledger takes only ASCII here and refuses `#เที่ยว` and `^café`.
const TAG_PATTERN = /^#[A-Za-z0-9_/.-]+(?![\p{L}\p{M}\p{N}_/.-])/u;
const LINK_PATTERN = /^\^[A-Za-z0-9_/.-]+(?![\p{L}\p{M}\p{N}_/.-])/u;
const NUMBER_PATTERN = /^-?[\d,]+(?:\.\d+)?(?!\p{M})/u;
/**
 * A word no other rule takes, read whole. The account rule looks for its colon
 * up to the end of a word, and would again from each letter after the first.
 */
const WORD_PATTERN = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}-]*/u;

/**
 * Consume one token from the stream and return its CodeMirror token name
 * (mapped to @lezer highlight tags by the editor), or null for plain text.
 *
 * Token order matters: directives and account paths run before the currency
 * rule so neither `open` nor `USD` is stolen by a broader pattern.
 */
export function tokenizeBeancount(
  stream: BeancountStream,
  state: BeancountState,
): string | null {
  // Continue an open string across lines
  if (state.inStr) {
    consumeStringBody(stream, state);
    return "string";
  }

  if (stream.eatSpace()) return null;

  // Line comment
  if (stream.match(/^;.*/)) return "comment";

  // String literal
  if (stream.peek() === '"') {
    stream.next(); // opening quote
    consumeStringBody(stream, state);
    return "string";
  }

  // Date  YYYY-MM-DD
  if (stream.match(DATE_PATTERN)) return "number";

  // Directives (must come before account/currency to avoid partial match)
  if (stream.match(DIRECTIVE_PATTERN)) return "keyword";

  // Transaction flags  * !
  if (stream.match(FLAG_PATTERN)) return "atom";

  // Account names  Assets:Checking:Main, Assets:银行
  if (stream.match(ACCOUNT_PATTERN)) return "variableName";

  // Tags  #tag
  if (stream.match(TAG_PATTERN)) return "tagName";

  // Links  ^link
  if (stream.match(LINK_PATTERN)) return "labelName";

  // Currency codes  USD EUR BTC
  if (stream.match(CURRENCY_PATTERN)) return "typeName";

  // Numbers / amounts
  if (stream.match(NUMBER_PATTERN)) return "number";

  if (!stream.match(WORD_PATTERN)) stream.next();
  return null;
}

/**
 * Consume string content up to and including the closing quote. An escaped
 * quote (`\"`) never closes the string. A line that ends inside a string
 * leaves `state.inStr` set so the next line continues as string content.
 */
function consumeStringBody(
  stream: BeancountStream,
  state: BeancountState,
): void {
  state.inStr = false;
  while (!stream.eol()) {
    const ch = stream.next();
    if (ch === "\\") {
      stream.next();
      continue;
    }
    if (ch === '"') return;
  }
  state.inStr = true;
}

// ─── Indentation ─────────────────────────────────────────────────────────────

const DATED_LINE = /^\d{4}-\d{2}-\d{2}(?:\s|$)/u;
/** A transaction header: a date, then a flag (`*`, `!`, `P`, …) or `txn`. */
const TRANSACTION_HEADER = /^\d{4}-\d{2}-\d{2}\s+(?:txn|[*!&#?%A-Z])(?:\s|$)/u;

/**
 * The indentation the line being started gets after Enter (w21/338). Without a
 * language rule CodeMirror copies the current line's indentation, so after a
 * posting a blank line and the next line both started at two spaces and a new
 * date line was indented, which bean-check refuses ("unexpected INDENT"); after
 * a header the first posting started at column 0.
 *
 * - Before text that starts a directive (a date) or after a blank line: 0.
 * - After a transaction header or an indented line (a posting, metadata): one
 *   unit. A one-line directive (`price`, `open`, `balance`, …) takes none: the
 *   next line there is the next directive, and an indented date is a syntax
 *   error (w21/688).
 * - Otherwise `null`, leaving CodeMirror's default.
 *
 * `previousLine` is the line above the one being indented, or null at the top.
 */
export function beancountIndent(
  previousLine: string | null,
  textAfter: string,
  unit: number,
): number | null {
  if (DATED_LINE.test(textAfter.trimStart())) return 0;
  if (previousLine === null || previousLine.trim() === "") return 0;
  if (TRANSACTION_HEADER.test(previousLine)) return unit;
  if (DATED_LINE.test(previousLine)) return 0;
  if (/^\s/u.test(previousLine)) return unit;
  return null;
}
