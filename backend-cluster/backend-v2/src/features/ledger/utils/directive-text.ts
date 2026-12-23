import { BadUserInputError } from "@/shared/errors";
import type { LineEdit } from "./bean-check-errors";
import { splitByteOrderMark } from "./byte-order-mark";
import {
  normalizeIsoDate,
  parseDirectiveDate,
  SOURCE_DATE_PATTERN,
} from "./directive-date";
import { isRefusedDate, refusesLineStart } from "./refused-line-start";
import { isSkippedLine } from "./skipped-line";
import {
  afterClosedString,
  DATED_HEADER_TOKEN,
  findCustomDirectiveRecovery,
  findLastStackStatementStart,
  findRecoveredDatedHeader,
  findStatementKeyword,
  withStrayQuotesMasked,
} from "./stray-quotes";

/**
 * Beancount text, as directives (w2/m28:t005).
 *
 * Agents write Beancount fluently — it is the format they already maintain in
 * local ledgers — and the hosted write path asked them to learn a 5 KB
 * structured entry schema instead. The field audit's agents did neither:
 * they reached for `editLedgerFiles` and did string surgery, which is how
 * entries ended up appended to `main.bean` out of date order.
 *
 * This module is the small amount of understanding needed to accept the text
 * an agent would write: which directives it contains, so a call can be routed
 * and counted, and where each one belongs in a file that is kept in date
 * order. It is deliberately *not* a Beancount parser — the ledger service
 * bean-checks the projected file, which is the authority on whether the text
 * is valid. What is enforced here is only that the input is directives at all,
 * so a caller who pastes prose or a diff learns that before anything is
 * written.
 */

/** Directive keywords that carry no date and start at column 0. */
const UNDATED_KEYWORDS = new Set([
  "option",
  "include",
  "plugin",
  "pushtag",
  "poptag",
  "pushmeta",
  "popmeta",
]);

/**
 * Undated statements that configure the ledger rather than record anything
 * (w23-routine/018). An appended `option "operating_currency"` changes every report's
 * currency, `plugin "…auto_accounts"` switches off the open-account check this
 * tool's own validation relies on, and `include` pulls in a whole file — each
 * reported "No new bean-check errors". They are refused as text to append;
 * a deliberate configuration change is a file edit. `pushtag`/`poptag` and
 * `pushmeta`/`popmeta` only annotate the entries between them, so they are
 * applied to those entries instead (see `TagStack`).
 */
const CONFIGURATION_KEYWORDS = new Set(["option", "plugin", "include"]);

/**
 * Refuse any configuration (`option`, `plugin`, `include`) or stack
 * (`pushtag`, `poptag`, `pushmeta`, `popmeta`) statement recovered from
 * `maskedLine` starting at `from` (w31-routine/559, w31-routine/566). Stock
 * Beancount and the hosted engine recover and execute statements placed on an
 * indented line, trailing on a dated header or posting/metadata line, or after
 * a closed multiline string.
 */
function assertNoEmbeddedStatement(
  line: string,
  maskedLine: string,
  lineNumber: number,
  from = 0,
): void {
  const embedded = findStatementKeyword(maskedLine, from);
  if (embedded === null) return;
  if (CONFIGURATION_KEYWORDS.has(embedded)) {
    throw new BadUserInputError(
      `line ${lineNumber}: \`${embedded}\` configures the ledger and is not appended as an entry: ${line.trim()}`,
      "text",
      CONFIGURATION_LINE_HINT,
    );
  }
  throw new BadUserInputError(
    `line ${lineNumber}: \`${embedded}\` must start at column zero: ${line.trim()}`,
    "text",
  );
}

/**
 * Refuse a dated directive recovered from `maskedLine` (indented, trailing on
 * a dated header, posting, metadata, or stack line, or after a closed
 * multiline string) (w31-routine/577). Stock Beancount and the hosted engine
 * recover and execute it under its own date and kind, which would misroute it
 * and bypass budget account checks.
 */
function refuseEmbeddedDirective(line: string, lineNumber: number): never {
  throw new BadUserInputError(
    `line ${lineNumber}: each dated directive must start on its own line at column zero: ${line.trim()}`,
    "text",
  );
}

/**
 * One line read from `inString` on (`"` escapes with a backslash; `;` outside
 * a string starts a comment): where its comment starts, or its length if it
 * has none; its code with each string blanked out; and whether it ends inside
 * a string.
 */
function scanLine(
  line: string,
  inString = false,
): { comment: number; code: string; inString: boolean } {
  let code = "";
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (inString) {
      if (char === "\\") i += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
      code += " ";
    } else if (char === ";") return { comment: i, code, inString };
    else code += char;
  }
  return { comment: line.length, code, inString };
}

/** Where a line's comment starts, outside any string; its length if none. */
const commentStart = (line: string): number => scanLine(line).comment;

/** A `pushtag`/`poptag`/`pushmeta`/`popmeta` line, read. */
type StackStatement =
  | { readonly keyword: "pushtag" | "poptag"; readonly tag: string }
  | {
      readonly keyword: "pushmeta" | "popmeta";
      readonly key: string;
      readonly value: string;
    };

/**
 * A metadata value's tokens as Beancount's lexer splits them: a string (one
 * that runs on to the next line too), a date, a number, a futures currency,
 * an operator or parenthesis, or a word (an account, a currency, a tag, a
 * bool, or anything else the lexer judges).
 */
const VALUE_TOKEN =
  /\s*(?:("(?:[^"\\]|\\.)*(?:"|$))|(\d{4,}[-/]\d+[-/]\d+)|(\d[\d,]*(?:\.\d*)?)|(\/[0-9'._-]*[A-Z][^\s"()]*)|([-+*/()])|([^\s"()+*/-][^\s"()]*))/y;
const VALUE_CURRENCY = /^(?:\/[0-9'._-]*)?[A-Z][A-Z0-9'._-]*$/;
/** A bool spelled otherwise than `TRUE` or `FALSE`; not a key's or an account's colon. */
const LOWERCASE_BOOL = /^(?:[tT]rue|[fF]alse)(?![A-Za-z0-9_-]*:)/;
type ValueToken = { kind: "value" | "number" | "op" | "word"; text: string };

/**
 * Whether `value`, after a `pushmeta` key, is one metadata value as
 * Beancount's grammar reads one (w31-routine/243): a string, a date, an account, a
 * currency, a tag, a bool or `NULL`, or a number expression with an optional
 * currency. Any one word passes, for the ledger's own check to judge; two
 * values side by side (`"a" "b"`, `1 USD 2`), or an operator with nothing
 * after it (`1 +`), are a syntax error Beancount drops the statement for, so
 * it pushes nothing.
 */
function isOneMetadataValue(value: string): boolean {
  const tokens: ValueToken[] = [];
  for (let at = 0; at < value.length; ) {
    VALUE_TOKEN.lastIndex = at;
    const found = VALUE_TOKEN.exec(value);
    if (found === null) return /^\s*$/.test(value.slice(at));
    const [, string, date, number, futures, op] = found;
    tokens.push({
      kind:
        string !== undefined || date !== undefined
          ? "value"
          : number !== undefined
            ? "number"
            : op !== undefined
              ? "op"
              : "word",
      text: (string ?? date ?? number ?? futures ?? op ?? found[6])!,
    });
    at = VALUE_TOKEN.lastIndex;
  }
  if (tokens.length <= 1) return tokens[0]?.kind !== "op";
  // A number expression, then at most a currency.
  let next = 0;
  const sees = (...ops: string[]) =>
    tokens[next]?.kind === "op" && ops.includes(tokens[next].text);
  const unary = (): boolean => {
    if (sees("+", "-")) {
      next += 1;
      return unary();
    }
    if (sees("(")) {
      next += 1;
      if (!expression() || !sees(")")) return false;
      next += 1;
      return true;
    }
    if (tokens[next]?.kind !== "number") return false;
    next += 1;
    return true;
  };
  const product = (): boolean => {
    if (!unary()) return false;
    while (sees("*", "/")) {
      next += 1;
      if (!unary()) return false;
    }
    return true;
  };
  const expression = (): boolean => {
    if (!product()) return false;
    while (sees("+", "-")) {
      next += 1;
      if (!product()) return false;
    }
    return true;
  };
  if (!expression()) return false;
  const currency = tokens[next];
  if (
    currency?.kind === "word" &&
    VALUE_CURRENCY.test(currency.text) &&
    !["TRUE", "FALSE", "NULL"].includes(currency.text)
  ) {
    next += 1;
  }
  return next === tokens.length;
}

/**
 * Read a stack statement at column 0: null when the line is not one, and
 * what is wrong with it, as a string, when it is one written wrongly.
 */
function readStackStatement(
  line: string,
  {
    allowEmptyPushmeta = false,
    strictTag = false,
  }: { allowEmptyPushmeta?: boolean; strictTag?: boolean } = {},
): StackStatement | string | null {
  const keyword = /^(pushtag|poptag|pushmeta|popmeta)\b/.exec(line)?.[1] as
    | StackStatement["keyword"]
    | undefined;
  if (!keyword) return null;
  const body = line.slice(keyword.length, commentStart(line)).trim();
  if (keyword === "pushtag" || keyword === "poptag") {
    const tag = (strictTag ? /^#([A-Za-z0-9_/.-]+)$/ : /^#([^\s#^]+)$/).exec(
      body,
    )?.[1];
    return tag ? { keyword, tag } : `\`${keyword}\` takes one #tag`;
  }
  const pair = /^([a-z][A-Za-z0-9_-]+):\s*(.*)$/.exec(body);
  if (!pair) {
    // The lexer's key needs two characters: a lone `k:` is not one (w23-routine/237).
    return /^[a-z]:/.test(body)
      ? "a metadata key needs at least two characters"
      : `\`${keyword}\` takes a metadata key`;
  }
  const [, key, value] = pair;
  if (keyword === "pushmeta" && !value) {
    return allowEmptyPushmeta
      ? { keyword, key, value }
      : "`pushmeta` needs a value";
  }
  // Beancount refuses either and drops it, so it pushes or pops nothing
  // (w31-routine/243).
  if (keyword === "pushmeta" && !isOneMetadataValue(value)) {
    return "`pushmeta` takes one value: a string, a date, an account, a currency, a tag, or a number with an optional currency";
  }
  if (keyword === "popmeta" && value) {
    return "`popmeta` takes a metadata key and nothing after it";
  }
  // Beancount's bools are TRUE and FALSE: its lexer refuses `true`, `True`,
  // `false` and `False`, and a word that starts with one, and drops the
  // statement, so it pushes nothing (w31-routine/248). Copied onto the entries, or
  // around one inserted inside it, the word would be refused there too.
  if (keyword === "pushmeta" && LOWERCASE_BOOL.test(value)) {
    return "`pushmeta` writes a bool as TRUE or FALSE, in capitals; Beancount refuses `true`, `True`, `false` and `False`";
  }
  // A date that is no calendar day is Beancount's lexer error, and it drops
  // the statement (w31-routine/259). Copied onto the entries, the date would be
  // refused on each of them.
  if (keyword === "pushmeta" && isRefusedDate(value)) {
    return "`pushmeta` writes a date that is no calendar day, which Beancount refuses; write a real day as YYYY-MM-DD, or quote the value to keep it as text";
  }
  return { keyword, key, value };
}

/**
 * The directives Beancount gives the `pushtag` stack's tags: transactions,
 * notes and documents (`_finalize_tags_links`; the ledger service restores
 * the engine's for notes and documents, w21/655). No other directive can
 * carry a tag.
 */
const STACK_TAGGED_KINDS: ReadonlySet<DirectiveKind> = new Set([
  "Transaction",
  "Note",
  "Document",
]);

/** A `#tag` token, read from a line's code outside its strings. */
const TAG_TOKEN = /#[^\s#^]+/g;

/**
 * The `pushtag`/`pushmeta` stacks, expanded onto the entries between push and
 * pop (w23-routine/041). The stack is positional in Beancount, and every appended
 * entry is moved to its date position, so the statements themselves would
 * end up apart from the entries they annotate: the tag silently dropped, or a
 * dangling `pushtag` breaking the file. Tags go on the directives Beancount
 * tags from the stack ({@link STACK_TAGGED_KINDS}); metadata goes on
 * transactions alone, the one directive Beancount's grammar gives the stack's
 * metadata (w31-routine/370).
 */
class TagStack {
  private readonly tags: { tag: string; line: number }[] = [];
  /**
   * Each pushed key's values, latest last (w31-routine/029). Beancount keeps a stack
   * per key: a second `pushmeta` of a key shadows the first until its
   * `popmeta`, which brings the first back.
   */
  private readonly meta = new Map<string, { value: string; line: number }[]>();

  /** Apply one statement; false when the line is not a stack statement. */
  apply(line: string, lineNumber: number): boolean {
    const statement = readStackStatement(line);
    if (statement === null) return false;
    const refuse = (problem: string) =>
      new BadUserInputError(
        `line ${lineNumber}: ${problem}: ${line.trim()}`,
        "text",
      );
    if (typeof statement === "string") throw refuse(statement);
    if ("tag" in statement) {
      const { keyword, tag } = statement;
      if (keyword === "pushtag") this.tags.push({ tag, line: lineNumber });
      else {
        const at = this.tags.map((entry) => entry.tag).lastIndexOf(tag);
        if (at === -1)
          throw refuse(`\`poptag #${tag}\` has no matching pushtag`);
        this.tags.splice(at, 1);
      }
      return true;
    }
    const { keyword, key, value } = statement;
    const values = this.meta.get(key);
    if (keyword === "pushmeta") {
      if (values) values.push({ value, line: lineNumber });
      else this.meta.set(key, [{ value, line: lineNumber }]);
    } else if (!values) {
      throw refuse(`\`popmeta ${key}:\` has no matching pushmeta`);
    } else {
      values.pop();
      if (values.length === 0) this.meta.delete(key);
    }
    return true;
  }

  /** A push left open at the end of the text is refused, naming its line. */
  assertClosed(): void {
    const open = this.tags[0] ?? [...this.meta.values()][0]?.[0];
    if (!open) return;
    throw new BadUserInputError(
      `line ${open.line}: pushed ${this.tags[0] ? `#${this.tags[0].tag}` : "metadata"} is never popped`,
      "text",
    );
  }

  /**
   * The directive's lines with the active tags and metadata written onto it,
   * as Beancount reads the same entry inside the scope (w31-routine/018, w31-routine/370).
   * Tags go after the header's last token and before its comment: on the
   * line its strings close on, since a narration or a note's comment can run
   * onto an indented line. Each key goes on its own line under a
   * transaction's header. A tag the entry writes itself, outside its
   * strings, and a key it sets above its first posting are not written
   * again.
   */
  annotate(lines: string[], head: number, kind: DirectiveKind): string[] {
    const own = new Set<string>();
    const readTags = (code: string) => {
      for (const tag of code.match(TAG_TOKEN) ?? []) own.add(tag);
    };
    let end = head;
    let scan = scanLine(lines[head]);
    readTags(scan.code);
    while (scan.inString && end + 1 < lines.length) {
      end += 1;
      scan = scanLine(lines[end], true);
      readTags(scan.code);
    }
    // A string that never closes is the text's own error; bean-check names it.
    if (scan.inString) return lines;

    // The entry's own metadata and tag lines run until its first posting.
    const keys = new Set<string>();
    let inside = false;
    for (const line of lines.slice(end + 1)) {
      const continued = inside;
      const read = scanLine(line, inside);
      inside = read.inString;
      if (continued) continue;
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(";")) continue;
      const key = /^\s+([a-z][A-Za-z0-9_-]+):/.exec(line)?.[1];
      if (key) keys.add(key);
      else if (/^[#^]/.test(trimmed)) readTags(read.code);
      else break;
    }

    const added = STACK_TAGGED_KINDS.has(kind)
      ? [...new Set(this.tags.map((entry) => `#${entry.tag}`))].filter(
          (tag) => !own.has(tag),
        )
      : [];
    const header = lines[end];
    const before = header.slice(0, scan.comment).trimEnd();
    const comment = header.slice(scan.comment);
    const annotated = [
      [before, ...added].join(" ") + (comment ? ` ${comment}` : ""),
    ];
    if (kind === "Transaction") {
      for (const [key, values] of this.meta) {
        if (!keys.has(key)) annotated.push(`  ${key}: ${values.at(-1)!.value}`);
      }
    }
    return [...lines.slice(0, end), ...annotated, ...lines.slice(end + 1)];
  }
}

/**
 * Dated directive keywords, mapped to the file-routing type
 * `resolveEntryFile` understands. Anything else after a date is a transaction
 * flag — `*`, `!`, `txn`, and the other flag characters Beancount allows.
 * Beancount has no `budget` keyword: a budget is a `custom` whose type is
 * `"budget"` ({@link CUSTOM_TYPE}).
 */
const DATED_KEYWORDS: Record<string, DirectiveKind> = {
  open: "Open",
  close: "Close",
  commodity: "Commodity",
  price: "Price",
  balance: "Balance",
  pad: "Pad",
  note: "Note",
  document: "Document",
  event: "Event",
  custom: "Custom",
  query: "Custom",
};

/**
 * What stock's lexer reads each string escape as (`cunescape`): `\n`, `\t`,
 * `\r`, `\f` and `\b` are their control characters, and any other escaped
 * character is itself, so `\"` reads `"`, `\\` reads `\` and `\g` reads `g`.
 */
const STRING_ESCAPES: Readonly<Record<string, string>> = {
  n: "\n",
  t: "\t",
  r: "\r",
  f: "\f",
  b: "\b",
};

/** Unescape a Beancount string literal's body as stock's lexer reads it. */
export const unescapeString = (text: string): string =>
  text.replace(/\\(.)/gsu, (_, next: string) => STRING_ESCAPES[next] ?? next);

/**
 * What follows `custom` on a directive's header: an optional blank and its
 * quoted type string (`custom"budget"` and `custom "bud\get"` read as stock's
 * lexer reads them, w31-routine/551). When the unescaped type is `"budget"`,
 * the directive is the `"Budget"` kind, so `budget_file` routes it as it
 * routes the same budget sent to `addLedgerEntries` (w31-routine/151). Any
 * other custom type stays `"Custom"`.
 */
const CUSTOM_TYPE = /^[ \t]*"((?:[^"\\]|\\.)*)"/;

type DirectiveKind =
  | "Transaction"
  | "Open"
  | "Close"
  | "Price"
  | "Balance"
  | "Note"
  | "Pad"
  | "Document"
  | "Budget"
  | "Commodity"
  | "Custom"
  | "Event";

export interface ParsedDirective {
  /** ISO date, or `null` for `option`/`include`/`plugin` and friends. */
  readonly date: string | null;
  readonly kind: DirectiveKind;
  /** The directive's own lines, comments above it included, without a trailing newline. */
  readonly text: string;
}

/**
 * A date at the start of a line as Beancount's lexer reads one: four or more
 * digits, `-` or `/`, the month, `-` or `/`, the day. `2026/08/25`, `2026-8-26`,
 * `02026-12-12`, and `2026-012-012` are all dates to the engine, and a ledger
 * converted from ledger-cli is full of them. Reading only `YYYY-MM-DD` left
 * such an entry out of the file's date order, so a new one landed above it
 * (w31-routine/109, w31-routine/576). The ledger service reads source dates
 * the same way (`SOURCE_DATE`, w31-routine/106, w31-routine/258); the packages
 * share no code, so it is restated here. A keyword ends before a `"` too
 * (`custom"budget"`, `event"loc"`, w31-routine/551), falling back to `\S+`
 * when the token itself starts with `"`, and horizontal whitespace between the
 * date and a valid directive keyword or flag is optional (`2026-01-01custom`,
 * `2026-01-01open`, `2026-01-01close`, `2026-01-01*`; w31-routine/568).
 */
const DATE_LINE = new RegExp(
  `^(${SOURCE_DATE_PATTERN})(?:[ \\t]+([^\\s"]+|\\S+)|(${DATED_HEADER_TOKEN}))`,
);

interface DirectiveHead {
  /** `YYYY-MM-DD` however the line spells it, or null for an undated directive. */
  readonly date: string | null;
  /** The date as the line spells it, or null for an undated directive. */
  readonly written: string | null;
  readonly kind: DirectiveKind;
}

/** Does this line start a directive at column 0? */
function directiveHead(line: string): DirectiveHead | null {
  const dated = DATE_LINE.exec(line);
  if (dated) {
    const [head, written, year, month, day, spacedKeyword, gluedKeyword] =
      dated;
    const date = normalizeIsoDate(year, month, day);
    if (date === undefined) return null;
    const keyword = spacedKeyword ?? gluedKeyword;
    const customType =
      keyword === "custom"
        ? CUSTOM_TYPE.exec(line.slice(head.length))?.[1]
        : undefined;
    return {
      date,
      written,
      kind:
        customType !== undefined && unescapeString(customType) === "budget"
          ? "Budget"
          : (DATED_KEYWORDS[keyword] ?? "Transaction"),
    };
  }
  const keyword = /^([a-z]+)\b/.exec(line)?.[1];
  if (keyword && UNDATED_KEYWORDS.has(keyword)) {
    return { date: null, written: null, kind: "Custom" };
  }
  return null;
}

/** Whether `lines` end inside a quoted string. */
const endsInsideString = (lines: readonly string[]): boolean =>
  lines.reduce((inside, line) => scanLine(line, inside).inString, false);

/**
 * What appended text with a quoted string that spans lines is told. REST,
 * GraphQL and MCP all append through {@link parseDirectiveText}, so it names
 * each surface's structured entry write and file update; it named MCP's only
 * (w31-routine/410).
 */
export const MULTI_LINE_STRING_HINT =
  "A quoted string cannot span lines in appended text. Put it on one line, add the entry as structured data (MCP `addLedgerEntries`, GraphQL `bulkEntries`, or REST `POST /api-gateway/v1/ledgers/{owner}/{name}/entries`), or edit the file (MCP `updateLedgerFiles`, GraphQL `updateLedgerFile`, or REST `PUT` on the file); both take a multi-line string.";

/**
 * What appended ledger configuration (`option`, `plugin`, `include`) is told:
 * each surface's file update, as {@link MULTI_LINE_STRING_HINT} names it
 * (w31-routine/410).
 */
export const CONFIGURATION_LINE_HINT =
  "Append dated directives only. To change the ledger's options, plugins or includes deliberately, edit the main file with MCP `updateLedgerFiles`, GraphQL `updateLedgerFile`, or REST `PUT` on the file.";

/**
 * Two things stock Beancount reads that the append's line classifier does
 * not (w23-routine/240): a date not spelled `YYYY-MM-DD` (`2026/09/01`, `2026-9-1`,
 * w31-routine/109), and a quoted string that spans lines, whose second line starts at
 * column 0. A file update takes both; naming the way out on each surface is
 * the difference between a dead end and a retry (w31-routine/410).
 */
function notADirectiveHint(
  head: DirectiveHead | null,
  open: readonly string[] | undefined,
): string | undefined {
  if (head?.written && head.written !== head.date) {
    return `Beancount reads ${head.written} as a date, but appended text takes only YYYY-MM-DD: write ${head.written} as ${head.date}, or edit the file with MCP \`updateLedgerFiles\`, GraphQL \`updateLedgerFile\`, or REST \`PUT\` on the file.`;
  }
  if (open && endsInsideString(open)) {
    return MULTI_LINE_STRING_HINT;
  }
  return undefined;
}

const isBlank = (line: string) => line.trim().length === 0;
/** An org-mode heading, which Beancount reads as a section title. */
const ORG_HEADING = /^\*+\s/;
const isComment = (line: string) => line.trimStart().startsWith(";");
/** Indented lines continue the directive above them. */
const isContinuation = (line: string) => /^[ \t]/.test(line);

/**
 * Split Beancount text into its directives.
 *
 * Throws `BadUserInputError` naming the offending line when a line at column 0
 * is neither blank, a comment, nor the start of a directive — the case where a
 * caller pasted prose, a diff, or JSON and would otherwise have it committed
 * verbatim and discover the problem as a bean-check error later.
 */
export function parseDirectiveText(text: string): ParsedDirective[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const { read: maskedLines, startsInString } = readLines(lines);
  const directives: ParsedDirective[] = [];
  // Comments and blanks seen since the last directive ended. They belong to
  // whatever comes next — a `; groceries` line above a transaction is that
  // transaction's comment — and are dropped if nothing does.
  let pending: string[] = [];
  let current: {
    head: ReturnType<typeof directiveHead>;
    lines: string[];
    /** Index of the directive's own first line, after any comments above it. */
    headLine: number;
  } | null = null;
  const stack = new TagStack();

  const flush = () => {
    if (!current?.head) return;
    directives.push({
      date: current.head.date,
      kind: current.head.kind,
      text: stack
        .annotate(current.lines, current.headLine, current.head.kind)
        .join("\n")
        .replace(/\s+$/, ""),
    });
    current = null;
  };

  let inCustomValues = false;

  lines.forEach((line, index) => {
    const masked = maskedLines[index];
    if (startsInString[index]) {
      const afterString = afterClosedString(masked);
      if (afterString !== null) {
        assertNoEmbeddedStatement(line, masked, index + 1, afterString);
        if (inCustomValues) {
          const custom = findCustomDirectiveRecovery(masked, afterString, {
            expectType: false,
          });
          if (custom.recoveredAt !== null) {
            refuseEmbeddedDirective(line, index + 1);
          }
          inCustomValues = custom.endsInCustomString;
        } else if (
          findRecoveredDatedHeader(masked, {
            from: afterString,
            allowCostSpec: false,
          }) !== null
        ) {
          refuseEmbeddedDirective(line, index + 1);
        }
      }
    } else {
      inCustomValues = false;
    }
    if (isBlank(line)) {
      // Keep a blank line that follows an active directive or a pending `;`
      // comment (e.g. `; section\n\n2026-08-25 note ...`), while still
      // ignoring leading blanks at the start of the input (w31-routine/498).
      if (current || pending.some((entry) => !isBlank(entry))) {
        pending.push(line);
      }
      return;
    }
    if (isContinuation(line)) {
      if (!startsInString[index]) {
        assertNoEmbeddedStatement(line, masked, index + 1);
        if (findIndentedDirectiveRecovery(masked) !== null) {
          refuseEmbeddedDirective(line, index + 1);
        }
      }
      if (!current) {
        throw new BadUserInputError(
          `line ${index + 1}: indented line has no directive above it: ${line.trim()}`,
        );
      }
      current.lines.push(...pending, line);
      pending = [];
      return;
    }
    if (isComment(line)) {
      pending.push(line);
      return;
    }
    const head = directiveHead(line);
    if (!head) {
      const rawDate = DATE_LINE.exec(line)?.[1];
      if (rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        parseDirectiveDate(rawDate);
      }
    }
    // New text is spelled `YYYY-MM-DD` (w23-routine/240), though the file it goes
    // into may spell its own dates otherwise.
    if (!head || head.written !== head.date) {
      throw new BadUserInputError(
        `line ${index + 1}: not a Beancount directive: ${line.trim()}`,
        "text",
        notADirectiveHint(head, current?.lines),
      );
    }
    const keyword = /^([a-z]+)\b/.exec(line)?.[1];
    if (keyword && CONFIGURATION_KEYWORDS.has(keyword)) {
      throw new BadUserInputError(
        `line ${index + 1}: \`${keyword}\` configures the ledger and is not appended as an entry: ${line.trim()}`,
        "text",
        CONFIGURATION_LINE_HINT,
      );
    }
    if (!startsInString[index]) {
      assertNoEmbeddedStatement(
        line,
        masked,
        index + 1,
        head.date === null && keyword ? keyword.length : 0,
      );
      const recovery = findColumnZeroDirectiveRecovery(masked);
      if (recovery.recoveredAt !== null) {
        refuseEmbeddedDirective(line, index + 1);
      }
      inCustomValues = recovery.endsInCustomString;
    }
    // The current directive takes the stack as it stood at its header.
    flush();
    if (stack.apply(line, index + 1)) return;
    current = { head, lines: [...pending, line], headLine: pending.length };
    pending = [];
  });
  flush();
  stack.assertClosed();

  if (directives.length === 0) {
    throw new BadUserInputError(
      'text contains no Beancount directives. Send directive text such as `2026-01-02 * "Payee" "Narration"` with its postings indented beneath.',
    );
  }
  return directives;
}

interface InsertedDirective {
  /** 1-based line the directive's header landed on. */
  readonly line: number;
  /**
   * 1-based line the directive's block starts on, ahead of any leading `;`
   * comments that travel with it (equals `line` when there are none).
   */
  readonly startLine: number;
}

export interface InsertionResult {
  readonly content: string;
  readonly inserted: readonly InsertedDirective[];
  /**
   * Every block this call wrote, separators and push lines included, in the
   * order it wrote them: what maps an error below them back to its line in
   * the file as it stands (w31-routine/116).
   */
  readonly insertions: readonly LineEdit[];
  /**
   * True when the file's existing directives were not already in date order,
   * so the new ones were appended at the end rather than threaded in. Saying
   * so is the point: silently "sorting" into an unsorted file would move an
   * entry somewhere the author did not put it.
   */
  readonly appended: boolean;
}

/**
 * Insert directives into a file, keeping it in date order.
 *
 * Each new directive lands after the last existing directive dated on or
 * before it. A file whose own directives are out of order gets them appended
 * at the end instead — see {@link InsertionResult.appended}. Neither place
 * may leave it inside a `pushtag`/`pushmeta` scope the file opened, or it
 * would take that scope's tag or metadata — see {@link outsideScopes}.
 */
export function insertDirectives(
  existing: string,
  directives: readonly ParsedDirective[],
): InsertionResult {
  // Read past a leading byte-order mark, as the engine does: in front of
  // line 1 it hid that line's `pushtag` or date, so an entry was threaded
  // into the file's scope or out of date order (w31-routine/100). It is written back.
  const { bom, text } = splitByteOrderMark(existing);
  // A Windows-authored file keeps CRLF: rejoining with LF rewrote every line,
  // so each append was a whole-file diff (w1/197). Detected as the ledger
  // service's own appends and edits detect it (w21/673, w21/252).
  const eol = lineEndingOf(text);
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized === "" ? [] : normalized.split("\n");

  // Where each existing directive starts, and on what date.
  const initialInString = lineStartsInString(lines);
  const heads: { index: number; date: string | null }[] = [];
  lines.forEach((line, index) => {
    if (
      initialInString[index] ||
      isBlank(line) ||
      isComment(line) ||
      isContinuation(line)
    )
      return;
    const head = directiveHead(line);
    if (head) heads.push({ index, date: head.date });
  });

  const dated = heads.filter((head) => head.date !== null);
  const sorted = dated.every(
    (head, i) => i === 0 || dated[i - 1].date! <= head.date!,
  );

  const inserted: { line: number; startLine: number }[] = [];
  const insertions: LineEdit[] = [];
  const working = [...lines];
  // Applied newest-first would shift the offsets of the ones after it, so
  // each insertion recomputes against the file as it now stands.
  for (const directive of directives) {
    // A later directive's text carries the blank line that separated it from
    // the one before; the prefix below is the only separator, so drop them.
    const lines = directive.text.split("\n");
    const first = lines.findIndex((line) => !isBlank(line));
    const block = first > 0 ? lines.slice(first) : lines;
    // Leading `;` comments (and any blank lines after them) travel in `block`
    // above the directive header, while `wrote[].line` and `/reports/entry-ids`
    // must locate the directive header itself (w31-routine/498).
    const foundHeader = block.findIndex(
      (line) => !isBlank(line) && !isComment(line) && !isSkippedLine(line),
    );
    const headerOffset = foundHeader === -1 ? 0 : foundHeader;
    const { read, startsInString } = readLines(working);
    const placed = sorted
      ? placeUnderHeading(working, directive, startsInString)
      : working.length;
    const past = pastRefusedLines(read, placed, startsInString, eol);
    // Past a `"` no later one closes, which Beancount's lexer reads as an
    // invalid token (w31-routine/266), the directive's own quotes would close it, and
    // the string would take the directive in. It stays above the refused
    // lines then, a blank line between, which keeps it, though it gives back
    // the entry above them.
    const below =
      past > placed &&
      takenIntoString(working, past, block) &&
      !takenIntoString(working, placed, block)
        ? placed
        : past;
    const { at, open, stepped } = outsideScopes(
      working,
      read,
      below,
      startsInString,
    );
    // `at > 0` already implies the file is non-empty and that `working[at-1]`
    // exists, so this is the whole condition.
    const prefix = at > 0 && !isBlank(working[at - 1]) ? [""] : [];
    // Stepped back, the directive sits just above the pushes it stepped over;
    // moved past a refused line, just above whatever follows it, and kept
    // above one, a blank line before it.
    const suffix =
      (stepped || past > placed) && at < working.length && !isBlank(working[at])
        ? [""]
        : [];
    const written = [
      ...prefix,
      ...open.map((push) => push.pop).reverse(),
      ...block,
      ...open.flatMap((push) => push.push),
      ...suffix,
    ];
    working.splice(at, 0, ...written);
    insertions.push({ at, lines: written.length });
    // A directive already placed at or below this one moves down with it;
    // the reported lines locate the entries' hashes (w23-routine/060).
    for (const earlier of inserted) {
      if (earlier.line > at) earlier.line += written.length;
      if (earlier.startLine > at) earlier.startLine += written.length;
    }
    const startLine = at + prefix.length + open.length + 1;
    inserted.push({ line: startLine + headerOffset, startLine });
  }

  const content = `${bom}${working.join(eol).replace(/(?:\r?\n)+$/, "")}${eol}`;
  return { content, inserted, insertions, appended: !sorted };
}

/**
 * `lines` as Beancount's lexer reads them, each `"` it reads inside an
 * invalid token written as `'` (`"Dell 27" Monitor"`, a `"` that never
 * closes, `withStrayQuotesMasked`, w31-routine/266), and whether each begins inside a
 * quoted string opened on an earlier line (w31-routine/098). Outside strings, a line
 * Beancount skips whole (`isSkippedLine`: a `*` org-mode heading, a `#` line,
 * and the rest, w31-routine/099) opens no string, and `;` starts a comment via
 * `scanLine`.
 */
function readLines(lines: readonly string[]): {
  read: string[];
  startsInString: boolean[];
} {
  const read = withStrayQuotesMasked(lines.join("\n")).split("\n");
  const startsInString: boolean[] = new Array(read.length);
  let inString = false;
  for (let i = 0; i < read.length; i += 1) {
    startsInString[i] = inString;
    if (!inString && isSkippedLine(read[i])) continue;
    inString = scanLine(read[i], inString).inString;
  }
  return { read, startsInString };
}

/** Whether each line in `lines` begins inside a quoted string ({@link readLines}). */
const lineStartsInString = (lines: readonly string[]): boolean[] =>
  readLines(lines).startsInString;

/**
 * The line of `content` whose `"` opens the string its 1-based line `line`
 * starts inside, as Beancount's lexer reads it ({@link readLines}): that
 * line's 0-based index, and its text from the quote on. Null where `line`
 * starts outside every string.
 *
 * A quote no later one closes, as a half-typed `note` leaves, is an invalid
 * token to Beancount, which reads the lines below as usual. Text written
 * below it that holds a `"` closes it, and Beancount reads every line in
 * between as the string's text (w31-routine/282).
 */
export function quoteOpeningLine(
  content: string,
  line: number,
): { index: number; text: string } | null {
  const lines = splitByteOrderMark(content)
    .text.replace(/\r\n?/g, "\n")
    .split("\n");
  const { read, startsInString } = readLines(lines);
  let index = line - 1;
  if (!startsInString[index]) return null;
  while (index > 0 && startsInString[index - 1]) index -= 1;
  index -= 1;
  // The last quote on the line that opens a string the line ends inside.
  let opening = 0;
  let inString = false;
  const text = read[index];
  for (let i = 0; i < text.length; i += 1) {
    if (inString) {
      if (text[i] === "\\") i += 1;
      else if (text[i] === '"') inString = false;
    } else if (text[i] === '"') {
      inString = true;
      opening = i;
    } else if (text[i] === ";") break;
  }
  return { index, text: lines[index].slice(opening) };
}

const INDENTED_META_KEY = /^[ \t]+([a-z][A-Za-z0-9_-]+):/;
const PUSHMETA_KEY = /^pushmeta[ \t]+([a-z][A-Za-z0-9_-]+):/;
const STARTS_WITH_CUSTOM = new RegExp(
  String.raw`^${SOURCE_DATE_PATTERN}[ \t]*custom(?=[ \t\r\n"]|$)`,
);

/**
 * Column index of a dated directive syntax-recovered on an indented line
 * `masked`, skipping a metadata key's own date value and only recognizing
 * `{...}` cost specs on non-metadata posting lines (w31-routine/577,
 * w31-routine/602).
 */
function findIndentedDirectiveRecovery(masked: string): number | null {
  const metaKey = INDENTED_META_KEY.exec(masked);
  return findRecoveredDatedHeader(masked, {
    from: metaKey ? metaKey[0].length : 0,
    skipMetaValue: metaKey !== null,
    allowCostSpec: metaKey === null,
  });
}

/**
 * Column index of a dated directive syntax-recovered past the header of a
 * column-0 directive or statement line `masked` (a `custom` line past its
 * first refused token, a double-date header, or a trailing dated directive on
 * a non-`custom` header or statement line), plus whether a `custom` line ended
 * inside an unclosed multiline string in its values (w31-routine/577,
 * w31-routine/602).
 */
function findColumnZeroDirectiveRecovery(masked: string): {
  recoveredAt: number | null;
  endsInCustomString: boolean;
} {
  const customPrefix = STARTS_WITH_CUSTOM.exec(masked);
  if (customPrefix) {
    return findCustomDirectiveRecovery(masked, customPrefix[0].length, {
      expectType: true,
    });
  }
  const pushmetaKey = PUSHMETA_KEY.exec(masked);
  const datedPrefix = DATE_LINE.exec(masked);
  const from = pushmetaKey
    ? pushmetaKey[0].length
    : datedPrefix
      ? datedPrefix[1].length
      : (/^([a-z]+)\b/.exec(masked)?.[0].length ?? 0);
  return {
    recoveredAt: findRecoveredDatedHeader(masked, {
      from,
      skipMetaValue: pushmetaKey !== null,
      allowCostSpec: false,
    }),
    endsInCustomString: false,
  };
}

/**
 * The line each directive in a whole ledger file starts on, 1-based, with
 * that line and the directive's kind: what a check of a file write reads
 * (w31-routine/168), where {@link parseDirectiveText} reads only text to append. A
 * blank, a comment, a line Beancount skips and a line inside a multi-line
 * string start none, and the file is read past a leading byte-order mark, as
 * the engine reads it (w31-routine/100). Date-glued, indented, and
 * syntax-recovered dated directives (which stock Beancount and the hosted
 * engine parse) are included too (w31-routine/568, w31-routine/602).
 */
export function directiveHeaders(
  text: string,
): { line: number; kind: ParsedDirective["kind"]; header: string }[] {
  const lines = splitByteOrderMark(text)
    .text.replace(/\r\n?/g, "\n")
    .split("\n");
  const { read: maskedLines, startsInString } = readLines(lines);
  const headers: {
    line: number;
    kind: ParsedDirective["kind"];
    header: string;
  }[] = [];
  let inDatedBlock = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const masked = maskedLines[index];
    if (startsInString[index]) continue;
    if (isBlank(line)) {
      inDatedBlock = false;
      continue;
    }
    if (isComment(line)) {
      if (!isContinuation(line)) inDatedBlock = false;
      continue;
    }
    if (isContinuation(line)) {
      const recoveredAt = findIndentedDirectiveRecovery(masked);
      if (recoveredAt === null) continue;
      const recoveredHeader = line.slice(recoveredAt);
      const head = directiveHead(recoveredHeader);
      if (!head || head.date === null) continue;
      // An indented dated directive inside a column-0 dated directive's body
      // drops that enclosing directive in stock Beancount and rustledger.
      if (inDatedBlock && headers.length > 0) headers.pop();
      headers.push({
        line: index + 1,
        kind: head.kind,
        header: recoveredHeader,
      });
      inDatedBlock = false;
      continue;
    }
    if (isSkippedLine(line)) {
      inDatedBlock = false;
      continue;
    }
    const head = directiveHead(line);
    if (!head) {
      inDatedBlock = false;
      const recoveredAt = findRecoveredDatedHeader(masked, {
        allowCostSpec: false,
      });
      if (recoveredAt === null) continue;
      const recoveredHeader = line.slice(recoveredAt);
      const recoveredHead = directiveHead(recoveredHeader);
      if (!recoveredHead || recoveredHead.date === null) continue;
      headers.push({
        line: index + 1,
        kind: recoveredHead.kind,
        header: recoveredHeader,
      });
      inDatedBlock = true;
      continue;
    }
    const { recoveredAt } = findColumnZeroDirectiveRecovery(masked);
    if (recoveredAt !== null) {
      const recoveredHeader = line.slice(recoveredAt);
      const recoveredHead = directiveHead(recoveredHeader);
      if (recoveredHead && recoveredHead.date !== null) {
        headers.push({
          line: index + 1,
          kind: recoveredHead.kind,
          header: recoveredHeader,
        });
        inDatedBlock = true;
        continue;
      }
    }
    headers.push({ line: index + 1, kind: head.kind, header: line });
    inDatedBlock = head.date !== null;
  }
  return headers;
}

/** CRLF when the file's first line ends that way, else LF. */
function lineEndingOf(content: string): "\r\n" | "\n" {
  const first = content.indexOf("\n");
  return first > 0 && content[first - 1] === "\r" ? "\r\n" : "\n";
}

/**
 * The line index a directive of this date belongs at: just past the end of
 * the last directive dated on or before it, so it follows that one rather
 * than splitting it from its postings. `after` is that directive's kind, null
 * when the directive goes first.
 */
function insertionPoint(
  lines: readonly string[],
  date: string | null,
  startsInString: readonly boolean[],
): { at: number; after: DirectiveKind | null } {
  if (date === null) return { at: lines.length, after: null };
  // The end of the last directive dated on or before this one. Null until we
  // have seen one, which is also what "insert at the top" looks like.
  let last: { end: number; kind: DirectiveKind } | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    if (startsInString[index]) continue;
    const line = lines[index];
    if (isBlank(line) || isComment(line) || isContinuation(line)) continue;
    const head = directiveHead(line);
    if (!head) continue;
    if (head.date !== null && head.date > date) {
      return last
        ? { at: last.end, after: last.kind }
        : { at: index, after: null };
    }
    last = { end: endOfBlock(lines, index, startsInString), kind: head.kind };
  }
  return last
    ? { at: last.end, after: last.kind }
    : { at: lines.length, after: null };
}

/**
 * Where a directive goes, past any org headings between its insertion point
 * and the next directive when it follows one of another kind: it then starts
 * the section those headings open. On the starter ledger the first
 * transaction followed the last `1970-01-01 open`, inside `* Accounts`, and
 * left `* Transactions` an empty heading at the bottom (w23-routine/076). One of the
 * same kind stays with its own, so a new `open` stays under `* Accounts` and a
 * transaction dated before a `* 2022` heading stays in 2021. A comment stops
 * the walk: it belongs to the directive below it.
 */
function placeUnderHeading(
  lines: readonly string[],
  directive: ParsedDirective,
  startsInString: readonly boolean[],
): number {
  const { at, after } = insertionPoint(lines, directive.date, startsInString);
  if (after === null || after === directive.kind) return at;
  let end = at;
  for (let index = at; index < lines.length; index += 1) {
    if (startsInString[index]) break;
    if (isBlank(lines[index])) continue;
    if (!ORG_HEADING.test(lines[index])) break;
    end = index + 1;
  }
  return end;
}

/**
 * Where a directive placed at `at` goes so that no column-0 line Beancount's
 * lexer refuses the start of ({@link refusesLineStart}: `remember to ask for
 * a receipt`, `1,00 coffee`, a `2026-13-45` header) stands straight below it
 * (w31-routine/271): past each such line, with the indented lines and string that go
 * on from it.
 *
 * Stock's parser drops the dated directive straight above such a line, and
 * since w31-routine/270 the ledger service does too. A directive placed by date right
 * after the entry above the line was committed, reported as added, and in no
 * balance. A blank line between the two would keep the new directive but
 * bring back the entry above, which the file has left out all along; below
 * the line, every entry already in the file reads as it did. `read` is the
 * file as {@link readLines} reads it, written with `eol` line breaks. A file
 * with no such line at `at` is placed as before.
 */
function pastRefusedLines(
  read: readonly string[],
  at: number,
  startsInString: readonly boolean[],
  eol: "\r\n" | "\n",
): number {
  const cr = eol === "\r\n" ? "\r" : "";
  let end = at;
  while (
    end < read.length &&
    !startsInString[end] &&
    refusesLineStart(`${read[end]}${cr}`)
  ) {
    end = endOfBlock(read, end, startsInString);
  }
  return end;
}

/** Whether `block`, written below line `at` after a blank line, starts inside a string a line above it opens. */
const takenIntoString = (
  lines: readonly string[],
  at: number,
  block: readonly string[],
): boolean =>
  readLines([...lines.slice(0, at), "", ...block]).startsInString[at + 1];

/** One past the last line belonging to the directive starting at `start`. */
function endOfBlock(
  lines: readonly string[],
  start: number,
  startsInString: readonly boolean[],
): number {
  let end = start + 1;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (startsInString[index]) {
      end = index + 1;
      continue;
    }
    const line = lines[index];
    if (isContinuation(line) && !isBlank(line)) {
      end = index + 1;
      continue;
    }
    if (isBlank(line)) continue;
    break;
  }
  return end;
}

/**
 * A push the file has opened and not closed: the line that closes it, and
 * the lines, as the file wrote them, that open it again.
 */
interface OpenPush {
  readonly pop: string;
  readonly push: readonly string[];
}

const MAY_HOLD_STACK_STATEMENT = /(?:push|pop)(?:tag|meta)/;
const MAY_PUSH_STATEMENT = /push(?:tag|meta)/;

/** A well-formed stack statement at column 0 of `line`; anything else is null. */
function fileStatement(line: string): StackStatement | null {
  const statement = readStackStatement(line, {
    allowEmptyPushmeta: true,
    strictTag: true,
  });
  return typeof statement === "object" ? statement : null;
}

/**
 * A plain column-0 stack statement on `line` (no indent, no error prefix, no
 * stray quote): the only push `outsideScopes` may step back over without
 * splitting an error line or a dated directive (w31-routine/572).
 */
function plainFileStatement(
  line: string,
  masked: string,
): StackStatement | null {
  return masked === line ? fileStatement(line) : null;
}

/**
 * Whether a column-0 line that did not resolve to a stack statement starts (or
 * recovers) a dated directive whose indented body continues onto later lines.
 */
function startsDatedBlock(line: string, masked: string): boolean {
  const head = directiveHead(line);
  if (!head) {
    return findRecoveredDatedHeader(masked, { allowCostSpec: false }) !== null;
  }
  if (head.date !== null) return true;
  return findColumnZeroDirectiveRecovery(masked).recoveredAt !== null;
}

/**
 * The target-file stack statement active on `line` (with its stray-quote-masked
 * text `masked`), plus the column-0 slice it starts at, or `null` when none
 * executes there (w31-routine/572).
 *
 * Matches stock Beancount and the ledger service (`withDeclarationsAsRead` +
 * `probeBlocks` + `PushScopes`): plain column-0 statements, indented top-level
 * stack statements outside dated bodies (without mistaking metadata keys like
 * `  pushtag: "val"` or indented error lines for them), and syntax-recovered
 * statements on column-0 lines or inside dated-directive bodies.
 */
function targetStackStatement(
  line: string,
  masked: string,
  inDatedBlock: boolean,
): { statement: StackStatement; slice: string } | null {
  if (masked !== line || !MAY_HOLD_STACK_STATEMENT.test(masked)) return null;
  if (isContinuation(line) && !inDatedBlock) {
    const slice = line.trimStart();
    const statement = fileStatement(slice);
    return statement ? { statement, slice } : null;
  }
  const at = findLastStackStatementStart(masked);
  if (at === null) return null;
  const slice = line.slice(at);
  const statement = fileStatement(slice);
  return statement ? { statement, slice } : null;
}

/**
 * The `pushtag`/`pushmeta` scopes open where line `end` starts, oldest first.
 * A pop closes the latest push of its tag or key, as in Beancount; one that
 * closes nothing is the file's own error and changes nothing here. Recognizes
 * plain column-0, indented top-level, and syntax-recovered stack statements
 * (w31-routine/572), emitting clean column-0 slices for re-pushing.
 */
function openPushes(
  lines: readonly string[],
  read: readonly string[],
  end: number,
  startsInString: readonly boolean[],
): OpenPush[] {
  let hasPush = false;
  for (let i = 0; i < end; i += 1) {
    if (MAY_PUSH_STATEMENT.test(lines[i])) {
      hasPush = true;
      break;
    }
  }
  if (!hasPush) return [];

  const open: OpenPush[] = [];
  let inDatedBlock = false;
  for (let index = 0; index < end; index += 1) {
    if (startsInString[index]) continue;
    const line = lines[index];
    const masked = read[index];
    if (isBlank(line)) {
      inDatedBlock = false;
      continue;
    }
    if (isComment(line)) {
      if (!isContinuation(line)) inDatedBlock = false;
      continue;
    }
    if (!isContinuation(line) && isSkippedLine(line)) {
      inDatedBlock = false;
      continue;
    }
    const found = targetStackStatement(line, masked, inDatedBlock);
    if (found) {
      inDatedBlock = false;
      const { statement, slice } = found;
      const pop =
        "tag" in statement
          ? `poptag #${statement.tag}`
          : `popmeta ${statement.key}:`;
      if (statement.keyword.startsWith("push")) {
        let scan = scanLine(slice);
        const push = [
          scan.inString ? slice : slice.slice(0, scan.comment).trimEnd(),
        ];
        let valid = true;
        while (scan.inString && index + 1 < end) {
          index += 1;
          const continuation = lines[index];
          const contMasked = read[index];
          if (contMasked !== continuation) valid = false;
          scan = scanLine(contMasked, true);
          if (!scan.inString) {
            const after = afterClosedString(contMasked);
            if (
              after === null ||
              contMasked.slice(after, scan.comment).trim() !== ""
            ) {
              valid = false;
            }
          }
          push.push(
            scan.inString
              ? continuation
              : continuation.slice(0, scan.comment).trimEnd(),
          );
        }
        if (valid && !scan.inString) open.push({ pop, push });
      } else {
        const at = open.map((push) => push.pop).lastIndexOf(pop);
        if (at !== -1) open.splice(at, 1);
      }
      continue;
    }
    if (isContinuation(line)) {
      if (inDatedBlock && masked === line && findStatementKeyword(masked)) {
        inDatedBlock = false;
      }
      continue;
    }
    inDatedBlock = masked === line && startsDatedBlock(line, masked);
  }
  return open;
}

/** A line a directive may step back over: a blank, a column-0 comment, a plain column-0 push. */
const precedesScope = (line: string, masked: string) =>
  isBlank(line) ||
  (isComment(line) && !isContinuation(line)) ||
  plainFileStatement(line, masked)?.keyword.startsWith("push") === true;

/**
 * Where a directive goes so that it is stored as written (w31-routine/015,
 * w31-routine/572). The target file's `pushtag` and `pushmeta` apply by
 * position, so a directive placed by date inside a scope the file opened took
 * its tag or metadata, and the write still read "No new bean-check errors".
 *
 * Placed just past a scope's plain column-0 opening pushes, it steps back
 * above them, and above the comments and blank lines among them: that is
 * before the scope's first entry, so the file stays in date order. Non-plain
 * (indented or syntax-recovered) pushes are never stepped over, so an error
 * line or enclosing directive is never split. A scope still open there, one it
 * falls strictly inside, is closed around it: `open` holds the pushes to pop
 * before it and push again at column 0, in the same order and with the same
 * values, after it.
 */
function outsideScopes(
  lines: readonly string[],
  read: readonly string[],
  at: number,
  startsInString: readonly boolean[],
): { at: number; open: OpenPush[]; stepped: boolean } {
  const open = openPushes(lines, read, at, startsInString);
  if (open.length === 0) return { at, open, stepped: false };
  let start = at;
  while (start > 0) {
    if (startsInString[start - 1]) {
      let head = start - 1;
      while (head > 0 && startsInString[head]) head -= 1;
      if (plainFileStatement(lines[head], read[head])?.keyword === "pushmeta") {
        start = head;
        continue;
      }
      break;
    }
    if (!precedesScope(lines[start - 1], read[start - 1])) break;
    start -= 1;
  }
  const outer =
    start < at ? openPushes(lines, read, start, startsInString) : open;
  return outer.length < open.length
    ? { at: start, open: outer, stepped: true }
    : { at, open, stepped: false };
}
