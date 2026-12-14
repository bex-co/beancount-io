/**
 * Where Beancount's lexer starts a string (w31-routine/266).
 *
 * Stock's lexer (beancount 3.2.3, `lexer.l`) reads a `"` as a string's start
 * only where a token starts, and only when the string closes: its rule is
 * `\"([^\\\"]|\\.)*\"`, so a string runs over line breaks but not over a `\`
 * before one. Where no rule matches, its default rule reads an invalid token
 * up to the next whitespace, any `"` in it included: after `"Dell 27"`,
 * `Monitor"` is one `Invalid token: 'Monitor"'`, and the lines below it read
 * as usual. A scanner that opens a string at any quote read every later line
 * as string and string as code, so `renameAccount` missed each posting after
 * the quote, and `appendLedgerText`'s placement and the include and decimal
 * scanners misread the rest of the file.
 *
 * The ledger service applies the same rule before the engine parses
 * (`backend-cluster/ledger/src/foundation/rustledger/stray-quotes.ts`, which
 * also names the tokens); packages share no code, so it is restated here.
 * Every scanner that tracks strings over ledger text reads
 * {@link withStrayQuotesMasked}'s text, beside `isSkippedLine` (w31-routine/099). A
 * column-0 tag line (`#NOTE bought a 27" monitor`) is read too: stock's lexer
 * reads tokens there, so its quote opens a string that runs to the next `"`,
 * and the quote that string runs into ends up inside an invalid token
 * (w31-routine/269).
 */

/** A token stock's lexer cannot read that holds a `"`, from `start` up to `end`. */
interface StrayToken {
  start: number;
  end: number;
}

/**
 * A rule of stock's lexer that may match at a token's start, in `lexer.l`'s
 * order, with how many characters of its match are trailing context: flex
 * counts them when it takes the longest match, then gives them back.
 */
interface Rule {
  pattern: RegExp;
  context: number;
}

const NON_ASCII = String.raw`[^\x00-\x7f]`;
const ACCOUNT_TYPE = String.raw`(?:[A-Z]|${NON_ASCII})(?:[A-Za-z0-9-]|${NON_ASCII})*`;
const ACCOUNT_NAME = String.raw`(?:[A-Z0-9]|${NON_ASCII})(?:[A-Za-z0-9-]|${NON_ASCII})*`;
const BOOL_RULE: Rule = { pattern: /TRUE|FALSE/y, context: 0 };
const NONE_RULE: Rule = { pattern: /NULL/y, context: 0 };
const CURRENCY_RULE: Rule = {
  pattern: /[A-Z][A-Z0-9'._-]*[A-Z0-9]/y,
  context: 0,
};
const SLASH_CURRENCY_RULE: Rule = {
  pattern: /\/[A-Z0-9'._-]*[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?/y,
  context: 0,
};
const PUNCT_RULE: Rule = {
  pattern: /@@|\{\{|\}\}|[|@{},~+\-/()#*:!&?%]/y,
  context: 0,
};
// A capital alone, before whitespace or end-of-line.
const CAPITAL_RULE: Rule = { pattern: /[A-Z](?=[ \t\r\n]|$)/y, context: 0 };
const KEYWORD_RULE: Rule = {
  pattern:
    /txn|balance|open|close|commodity|pad|event|query|custom|price|note|document|pushtag|poptag|pushmeta|popmeta|option|plugin|include/y,
  context: 0,
};
const DATE_RULE: Rule = {
  pattern: /[0-9]{4,}[-/][0-9]+[-/][0-9]+/y,
  context: 0,
};
const ACCOUNT_RULE: Rule = {
  pattern: new RegExp(`${ACCOUNT_TYPE}(?::${ACCOUNT_NAME})+`, "y"),
  context: 0,
};
// Flex takes `1,000` whole where `[0-9]+` would stop at `1`.
const NUMBER_RULE: Rule = {
  pattern: /(?:[0-9][0-9,]*[0-9]|[0-9])(?:\.[0-9]*)?/y,
  context: 0,
};
const RULES: readonly Rule[] = [
  BOOL_RULE,
  NONE_RULE,
  CURRENCY_RULE,
  SLASH_CURRENCY_RULE,
  PUNCT_RULE,
  CAPITAL_RULE,
  KEYWORD_RULE,
  DATE_RULE,
  ACCOUNT_RULE,
  NUMBER_RULE,
  { pattern: /[#^][A-Za-z0-9_/.-]+/y, context: 0 },
  // A key, before its colon.
  { pattern: /[a-z][A-Za-z0-9_-]+:/y, context: 1 },
];

/** A string as stock's lexer reads one: `\` escapes any character but a line break. */
const STRING = /"(?:[^\\"]|\\[^\n])*"/y;
/** What stock's lexer reads as an invalid token: everything up to whitespace. */
const INVALID = /[^ \t\n\r]+/y;
/** A run of characters that holds no string's start and no comment. */
const PLAIN_RUN = /[^ \t\r\n";]+/y;
/** A line Beancount skips, as `isSkippedLine` reads it (a tag line is none, w31-routine/269). */
const SKIPPED_LINE_START = /^(?:[*:!&?%]|#(?![A-Za-z0-9_/.-]))/;

/** The longest-matching stock lexer rule at `at` and where its token ends, or `undefined` where only the default rule matches. */
function matchToken(
  source: string,
  at: number,
): { rule: Rule; end: number } | undefined {
  let best: Rule | undefined;
  let bestLength = 0;
  for (const rule of RULES) {
    rule.pattern.lastIndex = at;
    if (!rule.pattern.test(source)) continue;
    const length = rule.pattern.lastIndex - at;
    if (length > bestLength) {
      best = rule;
      bestLength = length;
    }
  }
  return best === undefined
    ? undefined
    : { rule: best, end: at + bestLength - best.context };
}

/** Where the token stock's lexer reads at `at` ends, or `undefined` where only its default rule matches. */
function tokenEnd(source: string, at: number): number | undefined {
  return matchToken(source, at)?.end;
}

/** A `\` before a line break or a `"`: a string that may not close as a scanner reads it. */
const ESCAPED_BREAK_OR_QUOTE = /\\["\r\n]/;

/**
 * Whether `source` may hold a stray quote, so that only then is it read token
 * by token: a `\` before a line break or a `"`, a line with an odd number of
 * `"`, or a quote that opens a pair, its line's quotes paired in order, after
 * anything but a blank or the line's start.
 */
function mayHoldStrayQuote(source: string): boolean {
  if (ESCAPED_BREAK_OR_QUOTE.test(source)) return true;
  let opens = true;
  let lineEnd = source.indexOf("\n");
  for (
    let at = source.indexOf('"');
    at !== -1;
    at = source.indexOf('"', at + 1)
  ) {
    if (lineEnd !== -1 && at > lineEnd) {
      if (!opens) return true;
      lineEnd = source.indexOf("\n", at);
    }
    if (opens && at > 0 && !/[ \t\n]/.test(source[at - 1]!)) return true;
    opens = !opens;
  }
  return !opens;
}

/**
 * Each invalid token in `source` that holds a `"`, in order, as stock's lexer
 * reads the file: one a quote is reached inside (`Monitor"`, `$5"`), or one
 * that starts with a quote whose string cannot close (`"first line \`).
 */
function strayQuoteTokens(source: string): StrayToken[] {
  if (!source.includes('"') || !mayHoldStrayQuote(source)) return [];
  const strays: StrayToken[] = [];
  let at = 0;
  while (at < source.length) {
    const char = source[at]!;
    if (char === " " || char === "\t" || char === "\r" || char === "\n") {
      at += 1;
      continue;
    }
    if (
      char === ";" ||
      ((at === 0 || source[at - 1] === "\n") &&
        SKIPPED_LINE_START.test(source.slice(at, at + 2)))
    ) {
      const lineEnd = source.indexOf("\n", at);
      at = lineEnd === -1 ? source.length : lineEnd;
      continue;
    }
    if (char === '"') {
      STRING.lastIndex = at;
      if (STRING.test(source)) {
        at = STRING.lastIndex;
        continue;
      }
    } else {
      // A run that runs into no quote or comment holds no string and no quote.
      PLAIN_RUN.lastIndex = at;
      PLAIN_RUN.test(source);
      const next = source[PLAIN_RUN.lastIndex];
      if (next !== '"' && next !== ";") {
        at = PLAIN_RUN.lastIndex;
        continue;
      }
      const end = tokenEnd(source, at);
      if (end !== undefined) {
        at = end;
        continue;
      }
    }
    INVALID.lastIndex = at;
    INVALID.test(source);
    if (source.slice(at, INVALID.lastIndex).includes('"')) {
      strays.push({ start: at, end: INVALID.lastIndex });
    }
    at = INVALID.lastIndex;
  }
  return strays;
}

/**
 * `source` with each `"` stock's lexer reads inside an invalid token written
 * as `'`, one character for one, so no line or column moves and a scanner
 * that opens a string at any quote reads the strings stock reads.
 */
export function withStrayQuotesMasked(source: string): string {
  const strays = strayQuoteTokens(source);
  if (strays.length === 0) return source;
  let masked = "";
  let last = 0;
  for (const { start, end } of strays) {
    masked += source.slice(last, start);
    masked += source.slice(start, end).replace(/"/g, "'");
    last = end;
  }
  return masked + source.slice(last);
}

/**
 * Characters that may immediately follow a configuration or stack keyword when
 * stock Beancount's parser can recover and execute it as a statement (or when
 * it sits bare before `;` or end-of-line).
 */
const STATEMENT_FOLLOWERS: Readonly<Record<string, ReadonlySet<string>>> = {
  option: new Set([" ", "\t", '"', ";"]),
  plugin: new Set([" ", "\t", '"', ";"]),
  include: new Set([" ", "\t", '"', ";"]),
  pushtag: new Set([" ", "\t", "#", ";"]),
  poptag: new Set([" ", "\t", "#", ";"]),
  pushmeta: new Set([" ", "\t", ";"]),
  popmeta: new Set([" ", "\t", ";"]),
};

const STACK_STATEMENT_KEYWORDS: ReadonlySet<string> = new Set([
  "pushtag",
  "poptag",
  "pushmeta",
  "popmeta",
]);

function scanStatementKeywords(
  maskedLine: string,
  from: number,
  onKeyword: (word: string, at: number) => boolean | void,
): void {
  let at = from;
  while (at < maskedLine.length) {
    const char = maskedLine[at]!;
    if (char === " " || char === "\t" || char === "\r") {
      at += 1;
      continue;
    }
    if (char === ";") return;
    if (char === '"') {
      STRING.lastIndex = at;
      if (STRING.test(maskedLine)) {
        at = STRING.lastIndex;
        continue;
      }
      // On a stray-quote-masked line, an unclosed `"` opens a real multiline
      // string whose body covers the rest of this line.
      return;
    }
    const token = matchToken(maskedLine, at);
    if (token === undefined) {
      INVALID.lastIndex = at;
      INVALID.test(maskedLine);
      at = INVALID.lastIndex;
      continue;
    }
    if (token.rule === KEYWORD_RULE) {
      const word = maskedLine.slice(at, token.end);
      const followers = STATEMENT_FOLLOWERS[word];
      const next = maskedLine[token.end];
      if (
        followers !== undefined &&
        (next === undefined || followers.has(next))
      ) {
        if (onKeyword(word, at) === false) return;
      }
    }
    at = token.end;
  }
}

/**
 * The first configuration or stack statement keyword (`option`, `plugin`,
 * `include`, `pushtag`, `poptag`, `pushmeta`, `popmeta`) lexed on a single
 * stray-quote-masked line from `from` onward, outside strings and `;` comments
 * (w31-routine/559, w31-routine/566). Uses stock Beancount's longest-match
 * rules so strings (`"option"`), comments (`; option`), metadata keys
 * (`option:`, `my-option:`), tags/links (`#option`, `^include`), and accounts
 * (`Expenses:Option:Fee`, `Expenses:Stock-option`) are left untouched, while
 * statements placed at the start of an indented line or trailing after a
 * header, posting, metadata field, or closed string — spaced or glued — are
 * caught.
 */
export function findStatementKeyword(
  maskedLine: string,
  from = 0,
): string | null {
  let found: string | null = null;
  scanStatementKeywords(maskedLine, from, (word) => {
    found = word;
    return false;
  });
  return found;
}

/**
 * The last configuration or stack statement keyword (`option`, `plugin`,
 * `include`, `pushtag`, `poptag`, `pushmeta`, `popmeta`) lexed on a single
 * stray-quote-masked line outside strings and `;` comments, and its column
 * index, or `null` when none appears (w31-routine/573). Mirrors stock
 * Beancount's parser recovery: an earlier statement on the same line is
 * dropped when another statement starts later on that line.
 */
export function findLastStatementStart(
  maskedLine: string,
): { keyword: string; at: number } | null {
  let last: { keyword: string; at: number } | null = null;
  scanStatementKeywords(maskedLine, 0, (keyword, at) => {
    last = { keyword, at };
  });
  return last;
}

/**
 * Column index of the last stack statement keyword (`pushtag`, `poptag`,
 * `pushmeta`, `popmeta`) lexed on a single stray-quote-masked line, outside
 * strings and `;` comments, unless a configuration keyword (`option`,
 * `plugin`, `include`) follows it (w31-routine/572). Mirrors stock Beancount's
 * parser recovery: an earlier statement on the same line is dropped when
 * another statement starts later on that line.
 */
export function findLastStackStatementStart(maskedLine: string): number | null {
  const last = findLastStatementStart(maskedLine);
  return last !== null && STACK_STATEMENT_KEYWORDS.has(last.keyword)
    ? last.at
    : null;
}

/**
 * The keyword or flag that opens a dated directive right after its date (with
 * optional horizontal whitespace, e.g. `2026-01-01custom`, `2026-01-01open`,
 * `2026-01-01close`, `2026-01-01*`; w31-routine/568). Mirrors
 * `backend-cluster/ledger/src/foundation/rustledger/source-date.ts`.
 */
export const DATED_HEADER_TOKEN =
  "(?:open|close|pad|balance|note|document)(?=[ \\t\\r\\n]|$)" +
  "|(?:commodity|price)(?=[ \\t\\r\\nA-Z/]|$)" +
  '|(?:event|query|custom)(?=[ \\t\\r\\n"]|$)' +
  '|txn(?=[ \\t\\r\\n"#;^]|$)' +
  "|[*!&?%]" +
  "|#(?![A-Za-z0-9_/.-])" +
  "|[A-Z](?=[ \\t\\r\\n;]|$)";

const DATED_HEADER_AFTER_DATE = new RegExp(
  `[ \\t\\r]*(?:${DATED_HEADER_TOKEN})`,
  "y",
);
const CUSTOM_AFTER_DATE = /[ \t\r]*custom(?=[ \t\r\n"]|$)/y;
const MAY_HOLD_DATE = /\d{4}[-/]\d/;

/**
 * Index right after the closing `"` of a multiline string that opened on an
 * earlier line, or `null` if the string stays open past `maskedLine`.
 */
export function afterClosedString(maskedLine: string): number | null {
  for (let i = 0; i < maskedLine.length; i += 1) {
    if (maskedLine[i] === "\\") i += 1;
    else if (maskedLine[i] === '"') return i + 1;
  }
  return null;
}

/**
 * Column index of a dated directive recovered from `maskedLine` starting at
 * `from` (indented, past a refused token, or trailing another statement or
 * directive), outside strings, `;` comments, and `{...}` cost specs
 * (w31-routine/568). Returns `null` when none is recovered.
 */
export function findRecoveredDatedHeader(
  maskedLine: string,
  {
    from = 0,
    skipMetaValue = false,
    allowCostSpec = true,
  }: { from?: number; skipMetaValue?: boolean; allowCostSpec?: boolean } = {},
): number | null {
  if (!MAY_HOLD_DATE.test(maskedLine.slice(from))) return null;
  let at = from;
  let braceDepth = 0;
  let seenAccount = false;
  let costDelimBefore = false;
  let skipFirstDate = skipMetaValue;
  let recovered: number | null = null;
  while (at < maskedLine.length) {
    const char = maskedLine[at]!;
    if (char === " " || char === "\t" || char === "\r") {
      at += 1;
      continue;
    }
    if (char === ";") break;
    if (char === '"') {
      STRING.lastIndex = at;
      if (STRING.test(maskedLine)) {
        skipFirstDate = false;
        costDelimBefore = false;
        at = STRING.lastIndex;
        continue;
      }
      break;
    }
    const token = matchToken(maskedLine, at);
    if (token === undefined) {
      INVALID.lastIndex = at;
      INVALID.test(maskedLine);
      skipFirstDate = false;
      costDelimBefore = false;
      at = INVALID.lastIndex;
      continue;
    }
    const raw = maskedLine.slice(at, token.end);
    if (token.rule === ACCOUNT_RULE && braceDepth === 0) {
      seenAccount = true;
    }
    if (
      (raw === "{" || raw === "{{") &&
      allowCostSpec &&
      recovered === null &&
      seenAccount
    ) {
      braceDepth += 1;
      costDelimBefore = true;
      skipFirstDate = false;
      at = token.end;
      continue;
    }
    if ((raw === "}" || raw === "}}") && braceDepth > 0) {
      braceDepth -= 1;
      costDelimBefore = false;
      skipFirstDate = false;
      at = token.end;
      continue;
    }
    if (token.rule === DATE_RULE) {
      const inCostSlot = braceDepth > 0 && costDelimBefore;
      if (!inCostSlot) {
        if (braceDepth === 0 && skipFirstDate) {
          skipFirstDate = false;
          at = token.end;
          continue;
        }
        DATED_HEADER_AFTER_DATE.lastIndex = token.end;
        if (DATED_HEADER_AFTER_DATE.test(maskedLine)) {
          recovered = at;
          CUSTOM_AFTER_DATE.lastIndex = token.end;
          if (CUSTOM_AFTER_DATE.test(maskedLine)) {
            return (
              findCustomDirectiveRecovery(
                maskedLine,
                CUSTOM_AFTER_DATE.lastIndex,
                { expectType: true },
              ).recoveredAt ?? recovered
            );
          }
          at = DATED_HEADER_AFTER_DATE.lastIndex;
          continue;
        }
      }
    }
    costDelimBefore = braceDepth > 0 && raw === ",";
    skipFirstDate = false;
    at = token.end;
  }
  return recovered;
}

/**
 * Whether `maskedLine` from `from` onward (after a `custom` directive's
 * keyword, or after a closed multiline string inside its values) recovers a
 * dated directive past the first token stock Beancount's `custom` grammar
 * refuses (w31-routine/577).
 *
 * `custom` accepts a type string followed by `custom_value`s (`STRING`, `DATE`,
 * `BOOL`, `ACCOUNT`, or `number_expr CURRENCY?`), so a date value like
 * `2026-08-25 custom "x" 2026-08-26 * "flag"` is shifted as a value before `*`
 * errors and recovers nothing, while a date at or after a refused token
 * (`2026-08-25 custom 2026-08-26 * "x"`, `2026-08-25 custom "x" * 2026-08-26 * "x"`)
 * recovers that dated directive.
 */
export function findCustomDirectiveRecovery(
  maskedLine: string,
  from: number,
  { expectType }: { expectType: boolean },
): { recoveredAt: number | null; endsInCustomString: boolean } {
  const skipWs = (pos: number): number => {
    while (
      pos < maskedLine.length &&
      (maskedLine[pos] === " " ||
        maskedLine[pos] === "\t" ||
        maskedLine[pos] === "\r")
    ) {
      pos += 1;
    }
    return pos;
  };

  let at = skipWs(from);
  if (expectType) {
    if (at >= maskedLine.length || maskedLine[at] === ";") {
      return { recoveredAt: null, endsInCustomString: false };
    }
    if (maskedLine[at] !== '"') {
      return {
        recoveredAt: findRecoveredDatedHeader(maskedLine, {
          from: at,
          allowCostSpec: false,
        }),
        endsInCustomString: false,
      };
    }
    STRING.lastIndex = at;
    if (!STRING.test(maskedLine)) {
      return { recoveredAt: null, endsInCustomString: true };
    }
    at = STRING.lastIndex;
  }

  for (;;) {
    at = skipWs(at);
    if (at >= maskedLine.length || maskedLine[at] === ";") {
      return { recoveredAt: null, endsInCustomString: false };
    }
    if (maskedLine[at] === '"') {
      STRING.lastIndex = at;
      if (!STRING.test(maskedLine)) {
        return { recoveredAt: null, endsInCustomString: true };
      }
      at = STRING.lastIndex;
      continue;
    }
    const token = matchToken(maskedLine, at);
    if (
      token !== undefined &&
      (token.rule === DATE_RULE ||
        token.rule === BOOL_RULE ||
        token.rule === ACCOUNT_RULE)
    ) {
      at = token.end;
      continue;
    }
    const raw = token ? maskedLine.slice(at, token.end) : "";
    if (
      token !== undefined &&
      (token.rule === NUMBER_RULE ||
        (token.rule === PUNCT_RULE &&
          (raw === "+" || raw === "-" || raw === "(")))
    ) {
      let openParens = 0;
      let exprOk = true;
      outer: for (;;) {
        for (;;) {
          at = skipWs(at);
          const sign = matchToken(maskedLine, at);
          const signRaw = sign ? maskedLine.slice(at, sign.end) : "";
          if (
            sign?.rule === PUNCT_RULE &&
            (signRaw === "+" || signRaw === "-")
          ) {
            at = sign.end;
            continue;
          }
          break;
        }
        const op = matchToken(maskedLine, at);
        if (op?.rule === PUNCT_RULE && maskedLine.slice(at, op.end) === "(") {
          openParens += 1;
          at = op.end;
          continue;
        }
        if (op?.rule !== NUMBER_RULE) {
          exprOk = false;
          break outer;
        }
        at = op.end;
        for (;;) {
          at = skipWs(at);
          const next = matchToken(maskedLine, at);
          const nextRaw = next ? maskedLine.slice(at, next.end) : "";
          if (
            next?.rule === PUNCT_RULE &&
            (nextRaw === "*" ||
              nextRaw === "/" ||
              nextRaw === "+" ||
              nextRaw === "-")
          ) {
            at = next.end;
            break;
          }
          if (openParens === 0) break outer;
          if (next?.rule !== PUNCT_RULE || nextRaw !== ")") {
            exprOk = false;
            break outer;
          }
          openParens -= 1;
          at = next.end;
        }
      }
      if (!exprOk) {
        return {
          recoveredAt: findRecoveredDatedHeader(maskedLine, {
            from: at,
            allowCostSpec: false,
          }),
          endsInCustomString: false,
        };
      }
      at = skipWs(at);
      const currency = matchToken(maskedLine, at);
      if (
        currency !== undefined &&
        (currency.rule === CURRENCY_RULE ||
          currency.rule === SLASH_CURRENCY_RULE ||
          currency.rule === CAPITAL_RULE)
      ) {
        at = currency.end;
      }
      continue;
    }
    return {
      recoveredAt: findRecoveredDatedHeader(maskedLine, {
        from: at,
        allowCostSpec: false,
      }),
      endsInCustomString: false,
    };
  }
}
