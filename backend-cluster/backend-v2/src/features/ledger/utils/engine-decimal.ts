import { BadUserInputError, echoWithSuffix } from "@/shared/errors";
import { ACCOUNT_CHAR } from "./account-matcher";
import { splitByteOrderMark } from "./byte-order-mark";
import { isSkippedLine } from "./skipped-line";
import {
  afterClosedString,
  findRecoveredDatedHeader,
  withStrayQuotesMasked,
} from "./stray-quotes";

/**
 * The engine's Decimal holds 28 significant digits: a literal past that is an
 * error, or a changed value read back rounded. The structured-entry builder
 * refuses such literals (`backend-cluster/ledger` `entry-build.ts`, w21/997);
 * packages share no code, so this is the same rule restated for Beancount
 * text and setup opening balances, applied before any write or check
 * (`w23-routine/081`, `w31-routine/078`, `w31-routine/095`, `w31-routine/108`).
 */
export const MAX_DECIMAL_DIGITS = 28;

/** How much of an offending literal the refusal names before trimming. */
const LITERAL_PREVIEW = 64;

/**
 * A date as Beancount's lexer reads it (`[0-9]{4,}[\-/][0-9]+[\-/][0-9]+`):
 * four or more digits, `-` or `/`, the month, `-` or `/`, the day, so
 * `2026-9-1`, `2026/9/1`, `02026-12-12`, and `2026-012-012` are all dates
 * (`w31-routine/106`, `w31-routine/258`, `w31-routine/575`).
 */
const SOURCE_DATE = String.raw`\d{4,}[-/]\d+[-/]\d+`;

const WS = /\s+/y;
/**
 * Beancount's Flex lexer matches `DATE` without trailing context, so
 * date-glued headers (`2026-12-12custom`, `2026-12-12open`) and values
 * (`2026-12-12-0.5`) tokenize as a date followed by the next token.
 */
const DATE_TOKEN = new RegExp(SOURCE_DATE, "y");
const TAG_TOKEN = /#[^\s#^,;{}()]+/y;
const LINK_TOKEN = /\^[^\s#^,;{}()]+/y;
const SLASH_CURRENCY = /\/[A-Z][A-Za-z0-9'._-]*/y;
const UNSIGNED_NUMBER = /[0-9]+(?:,[0-9]+)*(?:\.[0-9]*)?/y;
const ALNUM_WORD = /[0-9A-Za-z'._-]+/y;
/**
 * Beancount's Flex lexer matches `KEY` (`[a-z][A-Za-z0-9_-]+/:`) without
 * requiring whitespace after `:`, so colon-glued metadata values (`num:123…`,
 * `num:-123…`, `num:+123…`, `num:(123…)`, `pushmeta num:123…`) are valid
 * (`w31-routine/584`). Account roots start with an uppercase, titlecase, or
 * caseless letter (`[\p{Lu}\p{Lt}\p{Lo}]`), never lowercase ASCII `[a-z]`.
 */
const META_KEY = /[a-z][A-Za-z0-9_-]+:/y;
const ACCOUNT_TOKEN = new RegExp(
  `[\\p{Lu}\\p{Lt}\\p{Lo}](?:${ACCOUNT_CHAR.source})*(?::(?:${ACCOUNT_CHAR.source})+)+`,
  "yu",
);
const WORD_TOKEN = /[\p{L}][\p{L}\p{Nd}'._-]*/uy;
const CURRENCY_WORD = /^(?:\/[A-Z]|[A-Za-z])[A-Za-z0-9'._-]*$/;
const CUSTOM_DIRECTIVE_START = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t\r]*custom(?=[ \t\r\n"]|$)`,
);
const INDENTED_META_KEY = /^[ \t]+[a-z][A-Za-z0-9_-]+:/;
const PUSHMETA_KEY = /^pushmeta[ \t]+[a-z][A-Za-z0-9_-]+:/;
/** A posting or metadata line: indented, as Beancount's grammar requires. */
const INDENTED_LINE = /^[ \t]/;
const EXPR_PUNCT = new Set(["+", "-", "*", "/", "(", ")"]);

type CodeTokenKind =
  | "date"
  | "tag"
  | "link"
  | "metaKey"
  | "account"
  | "number"
  | "word"
  | "punct";

interface CodeToken {
  readonly kind: CodeTokenKind;
  readonly text: string;
  readonly braceDepth: number;
}

/** Truncate an overly long offending decimal literal for error messages. */
export function formatEngineDecimalPreview(literal: string): string {
  return literal.length > LITERAL_PREVIEW
    ? `${literal.slice(0, LITERAL_PREVIEW)}…`
    : literal;
}

/**
 * Whether a decimal literal fits the engine's 28 digits, as written: leading
 * zeros carry no value, commas group, and every fraction digit counts — the
 * same count `fitsEngineDecimal` in the ledger service applies (w21/997).
 */
export function fitsEngineDecimal(literal: string): boolean {
  const unsigned = literal.replace(/^[+-]/, "").replace(/,/g, "");
  const dot = unsigned.indexOf(".");
  const whole = (dot === -1 ? unsigned : unsigned.slice(0, dot)).replace(
    /^0+/,
    "",
  );
  const fraction = dot === -1 ? "" : unsigned.slice(dot + 1);
  return (
    whole.length + fraction.length <= MAX_DECIMAL_DIGITS &&
    fraction.length <= MAX_DECIMAL_DIGITS
  );
}

/**
 * Strip quoted strings (respecting `\"` and `\\` escapes across lines) and `;`
 * comments outside strings from one line, returning its code and ending string
 * state.
 */
function scanLine(
  line: string,
  inString: boolean,
): { code: string; inString: boolean } {
  let code = "";
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (inString) {
      if (char === "\\") i += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
      code += " ";
    } else if (char === ";") {
      return { code, inString };
    } else {
      code += char;
    }
  }
  return { code, inString };
}

function matchSticky(re: RegExp, text: string, index: number): string | null {
  re.lastIndex = index;
  const match = re.exec(text);
  return match ? match[0] : null;
}

/** Tokenize one line's non-string, non-comment code, tracking `{...}` depth. */
function tokenizeCode(code: string, isIndentedLine: boolean): CodeToken[] {
  const tokens: CodeToken[] = [];
  let braceDepth = 0;
  for (let i = 0; i < code.length; ) {
    const ws = matchSticky(WS, code, i);
    if (ws) {
      i += ws.length;
      continue;
    }
    const char = code[i]!;
    if (char === "{") {
      tokens.push({ kind: "punct", text: "{", braceDepth });
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (char === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      tokens.push({ kind: "punct", text: "}", braceDepth });
      i += 1;
      continue;
    }
    const date = matchSticky(DATE_TOKEN, code, i);
    if (date) {
      tokens.push({ kind: "date", text: date, braceDepth });
      i += date.length;
      continue;
    }
    if (char === "#" && braceDepth === 0) {
      const tag = matchSticky(TAG_TOKEN, code, i);
      if (tag) {
        tokens.push({ kind: "tag", text: tag, braceDepth });
        i += tag.length;
        continue;
      }
    }
    if (char === "^") {
      const link = matchSticky(LINK_TOKEN, code, i);
      if (link) {
        tokens.push({ kind: "link", text: link, braceDepth });
        i += link.length;
        continue;
      }
    }
    if (char === "/") {
      const currency = matchSticky(SLASH_CURRENCY, code, i);
      if (currency) {
        tokens.push({ kind: "word", text: currency, braceDepth });
        i += currency.length;
        continue;
      }
    }
    const prev = tokens.at(-1);
    const canBeUnarySign =
      (char === "+" || char === "-") &&
      /[0-9]/.test(code[i + 1] ?? "") &&
      prev?.kind !== "number" &&
      !(prev?.kind === "punct" && (prev.text === ")" || prev.text === "}"));
    if (canBeUnarySign || (char >= "0" && char <= "9")) {
      const digitsAt = canBeUnarySign ? i + 1 : i;
      const digits = matchSticky(UNSIGNED_NUMBER, code, digitsAt);
      if (digits) {
        const end = digitsAt + digits.length;
        const after = code[end];
        // A capital right after the digits starts a currency, as Beancount's
        // lexer reads `1.00USD` (w31-routine/108); a lowercase letter, `_` or `.`
        // keeps the run one word, such as `2026abc`.
        if (after && /[a-z_.]/.test(after)) {
          if (canBeUnarySign) {
            tokens.push({ kind: "punct", text: char, braceDepth });
            i += 1;
            continue;
          }
          const word = matchSticky(ALNUM_WORD, code, i)!;
          tokens.push({ kind: "word", text: word, braceDepth });
          i += word.length;
          continue;
        }
        tokens.push({
          kind: "number",
          text: code.slice(i, end),
          braceDepth,
        });
        i = end;
        continue;
      }
    }
    const inMetaKeyPos =
      braceDepth === 0 &&
      ((isIndentedLine && tokens.length === 0) ||
        (prev?.kind === "word" && prev.text === "pushmeta"));
    if (inMetaKeyPos) {
      const metaKey = matchSticky(META_KEY, code, i);
      if (metaKey) {
        tokens.push({ kind: "metaKey", text: metaKey, braceDepth });
        i += metaKey.length;
        continue;
      }
    }
    const account = matchSticky(ACCOUNT_TOKEN, code, i);
    if (account) {
      tokens.push({ kind: "account", text: account, braceDepth });
      i += account.length;
      continue;
    }
    const word = matchSticky(WORD_TOKEN, code, i);
    if (word) {
      tokens.push({ kind: "word", text: word, braceDepth });
      i += word.length;
      continue;
    }
    tokens.push({ kind: "punct", text: char, braceDepth });
    i += 1;
  }
  return tokens;
}

function isExprToken(token: CodeToken): boolean {
  return (
    token.kind === "number" ||
    (token.kind === "punct" && EXPR_PUNCT.has(token.text))
  );
}

function isCurrencyWord(token: CodeToken | undefined): boolean {
  return token?.kind === "word" && CURRENCY_WORD.test(token.text);
}

/**
 * Numeric literals from one tokenized line that the Beancount engine parses as
 * `Decimal`: amounts and arithmetic expressions before a currency, `balance`
 * amounts before `~`, compound `{per # total}` / `{cost}` lot specs, bare
 * metadata numbers, and `custom` directive numeric values. On a posting line,
 * the units after the account and the price after `@` / `@@` count with or
 * without a currency, since Beancount infers a missing one (w31-routine/108).
 */
function lineAmountLiterals(
  tokens: readonly CodeToken[],
  isCustomDirective: boolean,
  isIndentedLine: boolean,
): string[] {
  const literals: string[] = [];
  let seenAccountOutsideBraces = false;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.kind === "account" && token.braceDepth === 0) {
      seenAccountOutsideBraces = true;
      continue;
    }
    if (!isExprToken(token)) continue;

    const start = i;
    let end = i;
    let hasNumber = token.kind === "number";
    while (end + 1 < tokens.length && isExprToken(tokens[end + 1]!)) {
      end += 1;
      if (tokens[end]!.kind === "number") hasNumber = true;
    }
    i = end;
    if (!hasNumber) continue;

    const prev = tokens[start - 1];
    const next = tokens[end + 1];
    const inBraces = token.braceDepth > 0;
    const isAmountContext =
      isCurrencyWord(next) ||
      (next?.kind === "punct" && next.text === "~") ||
      (inBraces &&
        ((next?.kind === "punct" && next.text === "#") ||
          (prev?.kind === "punct" && prev.text === "#") ||
          seenAccountOutsideBraces)) ||
      (prev?.kind === "metaKey" && end === tokens.length - 1) ||
      (isIndentedLine &&
        !inBraces &&
        (prev?.kind === "account" ||
          (prev?.kind === "punct" && prev.text === "@"))) ||
      isCustomDirective;

    if (!isAmountContext) continue;
    for (let j = start; j <= end; j += 1) {
      if (tokens[j]!.kind === "number") {
        literals.push(tokens[j]!.text);
      }
    }
  }
  return literals;
}

/**
 * The numeric literals a text would commit to the engine's `Decimal` parser,
 * skipping quoted strings (including escaped quotes and multiline strings),
 * `;` comments, and lines Beancount skips whole (`isSkippedLine`: a `*`
 * org-mode heading, a `#` line, and the rest, w31-routine/099). A `"` Beancount's
 * lexer reads inside an invalid token (`"Dell 27" Monitor"`) opens no string
 * (`withStrayQuotesMasked`, w31-routine/266). Line 1 is read past a
 * leading byte-order mark, as the engine reads it (w31-routine/100). When `onlyLines`
 * is given, string state is still tracked from line 0 so multiline strings
 * stay accurate, while only the named 0-based line indices are checked.
 */
export function textAmountLiterals(
  text: string,
  onlyLines?: ReadonlySet<number>,
): string[] {
  return amountLiteralsByLine(text, onlyLines).map(({ literal }) => literal);
}

/**
 * Column index where a `custom` directive header starts on `maskedLine` from
 * `from` onward — whether column-0, indented, date-glued (`2026-12-12custom`),
 * quote-glued (`2026-12-12custom"qa"`), extended-date (`02026-12-12 custom`,
 * `2026-012-012 custom`), or syntax-recovered after another directive,
 * statement, or refused token — or `null` when none starts on this line
 * (w31-routine/575).
 */
function findCustomDirectiveStart(maskedLine: string, from = 0): number | null {
  let startFrom = from;
  let skipMetaValue = false;
  if (from === 0) {
    const metaKey =
      INDENTED_META_KEY.exec(maskedLine) ?? PUSHMETA_KEY.exec(maskedLine);
    if (metaKey) {
      startFrom = metaKey[0].length;
      skipMetaValue = true;
    }
  }
  const recovered = findRecoveredDatedHeader(maskedLine, {
    from: startFrom,
    skipMetaValue,
  });
  return recovered !== null &&
    CUSTOM_DIRECTIVE_START.test(maskedLine.slice(recovered))
    ? recovered
    : null;
}

/** {@link textAmountLiterals}, each with the 0-based line it sits on. */
function amountLiteralsByLine(
  text: string,
  onlyLines?: ReadonlySet<number>,
): { literal: string; line: number }[] {
  const literals: { literal: string; line: number }[] = [];
  let inString = false;
  let inCustomDirective = false;
  const lines = withStrayQuotesMasked(splitByteOrderMark(text).text)
    .replace(/\r\n?/g, "\n")
    .split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (!inString && isSkippedLine(line)) continue;
    const startedInString = inString;
    const continuedCustom = startedInString && inCustomDirective;
    let customAt: number | null = null;
    if (!continuedCustom) {
      const from = startedInString ? afterClosedString(line) : 0;
      if (from !== null) {
        customAt = findCustomDirectiveStart(line, from);
      }
    }

    let prefixCode = "";
    let customCode = "";
    if (continuedCustom) {
      const scanned = scanLine(line, true);
      inString = scanned.inString;
      inCustomDirective = inString;
      customCode = scanned.code;
    } else if (customAt !== null) {
      if (customAt > 0) {
        prefixCode = scanLine(line.slice(0, customAt), startedInString).code;
      }
      const suffix = scanLine(line.slice(customAt), false);
      inString = suffix.inString;
      inCustomDirective = inString;
      customCode = suffix.code;
    } else {
      const scanned = scanLine(line, startedInString);
      inString = scanned.inString;
      inCustomDirective = false;
      prefixCode = scanned.code;
    }

    if (onlyLines && !onlyLines.has(index)) continue;
    if (prefixCode.trim()) {
      const isIndented = !startedInString && INDENTED_LINE.test(line);
      for (const literal of lineAmountLiterals(
        tokenizeCode(prefixCode, isIndented),
        false,
        isIndented,
      )) {
        literals.push({ literal, line: index });
      }
    }
    if (customCode.trim()) {
      for (const literal of lineAmountLiterals(
        tokenizeCode(customCode, false),
        true,
        false,
      )) {
        literals.push({ literal, line: index });
      }
    }
  }
  return literals;
}

/**
 * Refuse new Beancount text holding an amount past the engine's 28
 * significant digits, naming the literal and the limit. Binary callers
 * (a NUL byte) skip the scan: only text reaches the engine as amounts.
 *
 * A whole file's text names its `path` and the line the amount sits on
 * (`main.bean:4: amount …`), so a batch writer knows which file to fix, as
 * every other refusal in a batch says (w31-routine/438). `field` is the
 * request's argument holding the text, where the surface reports one.
 */
export function assertAmountsFitEngineDecimal(
  text: string,
  {
    onlyLines,
    path,
    field,
  }: { onlyLines?: ReadonlySet<number>; path?: string; field?: string } = {},
): void {
  if (text.includes("\0")) return;
  for (const { literal, line } of amountLiteralsByLine(text, onlyLines)) {
    if (!fitsEngineDecimal(literal)) {
      const shown = formatEngineDecimalPreview(literal);
      const where =
        path === undefined ? "" : `${echoWithSuffix(path, `:${line + 1}:`)} `;
      throw new BadUserInputError(
        `${where}amount ${shown} has more than ${MAX_DECIMAL_DIGITS} significant digits; the engine would read it back rounded`,
        field,
        `Shorten the amount to ${MAX_DECIMAL_DIGITS} significant digits or fewer.`,
      );
    }
  }
}
