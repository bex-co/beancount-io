import { getAccountRoot, type RootNames } from "../../../common/account-root";
import { foldArabicScript } from "../../../common/arabic-script-fold";
import { foldDottedI } from "../../../common/merchant-key";
import { patternRefusal } from "../../../common/pattern-complexity";
import { foldWidth } from "../../../common/width-fold";

/** Characters that make an account filter a pattern rather than an account name. */
const ACCOUNT_REGEX_SYNTAX = /[.*+?^${}()|[\]\\]/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * ß and the capital sharp S as "ss", as Python's `casefold` spells them —
 * the fold `bea`'s plain account filter compares with, so `strasse` names
 * `Assets:Straße` and `Assets:STRAẞE` there. JavaScript's `i` flag folds
 * neither spelling to the other, let alone to "ss". Plain names only: a
 * regex value keeps Python `re`'s reading, under which `ß` matches `ẞ` but
 * never "ss". The ledger's copy is `foldSharpS` in `directive-filter.ts`.
 */
function foldSharpS(text: string): string {
  return text.replace(/[ßẞ]/gu, "ss");
}

/**
 * ẞ as ß, for a pattern value only: Python `re` (and the ledger's `iu`
 * flags) fold the pair to one letter, so a pattern naming one spelling
 * selects the other, but never "ss" as a plain name does. JavaScript's `i`
 * flag folds neither spelling to the other, so both sides fold ẞ to ß.
 */
function foldCapitalSharpS(text: string): string {
  return text.replace(/ẞ/gu, "ß");
}

/**
 * Search-equivalent folding that preserves ASCII case (and therefore regex
 * escapes like `\A`, `\Z`, `(?P<name>…)`). Case-insensitivity is handled by
 * the regex `i` flag, keeping parity with the ledger's `directive-filter.ts`
 * and dashboard's `transaction-summary.ts`.
 */
export function foldForAccountMatch(text: string): string {
  return foldArabicScript(foldDottedI(foldWidth(text)));
}

/**
 * Whether `account` is a plain path starting from one of the ledger's roots
 * (e.g. `Assets:Bank:Checking` or `Gastos:Comida`), which matches that account
 * and its children rather than a run of components found anywhere in a name.
 */
export function isAnchoredRootAccount(
  account: string,
  roots: RootNames = {},
): boolean {
  return (
    account.includes(":") &&
    !ACCOUNT_REGEX_SYNTAX.test(account) &&
    getAccountRoot(account, roots) !== null
  );
}

/** Python's word characters (`str.isalnum()` or `_`), as the ledger spells them. */
const WORD = String.raw`[\p{L}\p{N}_]`;
const WORD_ITEMS = String.raw`\p{L}\p{N}_`;
/** Python's whitespace (`str.isspace()`), as the ledger spells it. */
const SPACE_ITEMS = String.raw`\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`;
/** Every other character: `\S` inside a class, as the ledger spells it. */
const NOT_SPACE_ITEMS = String.raw`\x00-\x08\x0e-\x1b\x21-\x84\x86-\x9f\xa1-\u167f\u1681-\u1fff\u200b-\u2027\u202a-\u202e\u2030-\u205e\u2060-\u2fff\u3001-\u{10ffff}`;
const BOUNDARY = `(?=(?<=${WORD})(?!${WORD})|(?<!${WORD})(?=${WORD}))`;
const NON_BOUNDARY = `(?=(?<=${WORD})(?=${WORD})|(?<!${WORD})(?!${WORD})(?!^$))`;

/** The class escapes outside a class, as the ledger's `python-pattern.ts` spells them. */
const ESCAPED_CATEGORIES: Readonly<Record<string, string>> = {
  "\\d": String.raw`\p{Nd}`,
  "\\D": String.raw`\P{Nd}`,
  "\\s": `[${SPACE_ITEMS}]`,
  "\\S": `[^${SPACE_ITEMS}]`,
  "\\w": WORD,
  "\\W": `[^${WORD_ITEMS}]`,
  "\\b": BOUNDARY,
  "\\B": NON_BOUNDARY,
};

/** The class escapes as items inside a class (`\W` aside: it negates the class). */
const CLASS_CATEGORY_ITEMS: Readonly<Record<string, string>> = {
  "\\d": String.raw`\p{Nd}`,
  "\\D": String.raw`\P{Nd}`,
  "\\s": SPACE_ITEMS,
  "\\S": NOT_SPACE_ITEMS,
  "\\w": WORD_ITEMS,
};

/**
 * Translate Python-only regex constructs the ledger accepts (`\A`, `\Z`,
 * `{,n}`, `(?#…)`, `(?i:…)`, `(?s:…)`, `(?m:…)`, global `(?x)`) so patterns
 * honored by the server select the same postings client-side. `\w`, `\d`,
 * `\s`, `\b` and their negations know every script, as Python's do:
 * JavaScript's ASCII `\w` stopped at the `é` in `Café`, so `^Expenses:\w+$`
 * selected none of the postings the server returned. Inside a class they
 * become class items; a `\W` there negates what the class holds and has no
 * spelling here, so the pattern falls back as it did before.
 */
function translatePythonOnly(source: string, categories = true): string {
  let rest = source;
  const verbosePrefix = /^\(\?([imsx]*)\)/u.exec(rest);
  const verbose = verbosePrefix !== null && verbosePrefix[1].includes("x");
  if (verbosePrefix !== null && verbose) {
    rest = rest.slice(verbosePrefix[0].length);
  }
  let out = "";
  let inClass = false;
  let classOpen = false;
  let index = 0;
  const take = (length: number): void => {
    out += rest.slice(index, index + length);
    index += length;
  };
  while (index < rest.length) {
    const char = rest[index];
    if (char === "\\" && index + 1 < rest.length) {
      const next = rest[index + 1];
      const escape = char + next;
      if (!inClass && (next === "A" || next === "Z")) {
        out += next === "A" ? "^" : "$";
      } else if (categories && !inClass && ESCAPED_CATEGORIES[escape]) {
        out += ESCAPED_CATEGORIES[escape];
      } else if (categories && inClass && CLASS_CATEGORY_ITEMS[escape]) {
        out += CLASS_CATEGORY_ITEMS[escape];
      } else if (categories && inClass && next === "W") {
        // `[\W…]` negates the class's word characters; no class spelling
        // here says that, so the caller falls back as it did before.
        throw new Error(`untranslatable \\W in class in ${source}`);
      } else {
        out += escape;
      }
      // An escape is an item, so a `]` after it closes the class (`[\w]`).
      classOpen = false;
      index += 2;
      continue;
    }
    if (!inClass) {
      if (rest.startsWith("(?#", index)) {
        const end = rest.indexOf(")", index + 3);
        if (end === -1) throw new Error(`unclosed (?# comment in ${source}`);
        index = end + 1;
        continue;
      }
      if (
        rest.startsWith("(?i:", index) ||
        rest.startsWith("(?s:", index) ||
        rest.startsWith("(?m:", index)
      ) {
        out += "(?:";
        index += 4;
        continue;
      }
      if (char === "{") {
        const bounded = /^\{,(\d+)\}/u.exec(rest.slice(index));
        if (bounded) {
          out += `{0,${bounded[1]}}`;
          index += bounded[0].length;
          continue;
        }
      }
      if (verbose && (char === "#" || " \t\n\r\v\f".includes(char))) {
        if (char === "#") {
          const newline = rest.indexOf("\n", index);
          index = newline === -1 ? rest.length : newline;
        } else {
          index += 1;
        }
        continue;
      }
      if (char === "[") {
        inClass = true;
        classOpen = true;
        take(1);
        continue;
      }
    } else if (char === "]" && !classOpen) {
      inClass = false;
      take(1);
      continue;
    } else {
      classOpen = false;
      take(1);
      continue;
    }
    take(1);
  }
  return out;
}

/**
 * Escaped punctuation JavaScript's `u` flag refuses (`\:`) as the mark
 * itself, as Python reads it. Only marks the flag refuses: a syntax mark
 * (`\(`, `\]`) keeps its escape, and `\-` keeps its own inside a class,
 * where it is not a range's dash. Letters keep theirs (`\n`, `\101`):
 * those are the `i`-only fallback's business below.
 */
function withoutRefusedPunctuationEscapes(source: string): string {
  let out = "";
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    const code = next?.codePointAt(0) ?? 0;
    const punctuation =
      (code >= 33 && code <= 47) ||
      (code >= 58 && code <= 64) ||
      (code >= 91 && code <= 96) ||
      (code >= 123 && code <= 126);
    if (
      char === "\\" &&
      next !== undefined &&
      punctuation &&
      !/[A-Za-z0-9^$\\.*+?()[\]{}|/-]/u.test(next)
    ) {
      out += next;
      index += 1;
    } else {
      out += char;
    }
  }
  return out;
}

// The translated spellings carry Unicode classes, so they compile with
// `iu` as the ledger's do; a pattern the `u` flag refuses but `i` reads as
// Python does (an identity escape, an octal) keeps the plain reading it
// had before, never a worse one.
function compilePattern(pattern: string): RegExp {
  try {
    return new RegExp(translatePythonOnly(pattern), "iu");
  } catch {
    try {
      let source = pattern;
      const flags = new Set(["i", "u"]);
      const inlineFlags = source.match(/^\(\?([ims]+)\)/u);
      if (inlineFlags) {
        for (const flag of inlineFlags[1]) flags.add(flag);
        source = source.slice(inlineFlags[0].length);
      }
      source = translatePythonOnly(source);
      source = source
        .replace(/\(\?P<([A-Za-z_][A-Za-z0-9_]*)>/gu, "(?<$1>")
        .replace(/\(\?P=([A-Za-z_][A-Za-z0-9_]*)\)/gu, "\\k<$1>");
      source = withoutRefusedPunctuationEscapes(source);
      return new RegExp(source, [...flags].join(""));
    } catch {
      let source = pattern;
      const flags = new Set(["i"]);
      const inlineFlags = source.match(/^\(\?([ims]+)\)/u);
      if (inlineFlags) {
        for (const flag of inlineFlags[1]) flags.add(flag);
        source = source.slice(inlineFlags[0].length);
      }
      source = translatePythonOnly(source, false);
      source = source
        .replace(/\(\?P<([A-Za-z_][A-Za-z0-9_]*)>/gu, "(?<$1>")
        .replace(/\(\?P=([A-Za-z_][A-Za-z0-9_]*)\)/gu, "\\k<$1>");
      // Unchanged from the pattern: still worth compiling, now with the
      // plain flags the `u` reading refused it under.
      return new RegExp(source, [...flags].join(""));
    }
  }
}

/**
 * The regex `filter` runs as, or null when it is invalid or refused. The limits
 * (`pattern-complexity.ts`, the ledger's own) read the regex that compiled, not
 * the filter as written: Python and JavaScript can read one spelling
 * differently, so the server accepting a filter does not bound its cost here.
 */
function runnablePattern(filter: string): RegExp | null {
  try {
    const pattern = compilePattern(
      foldCapitalSharpS(foldForAccountMatch(filter)),
    );
    const refusal = patternRefusal(pattern.source, pattern.flags, filter);
    return refusal === undefined ? pattern : null;
  } catch {
    return null;
  }
}

/** The last filter's pattern: every row of a list asks for the same one. */
let lastPattern: { filter: string; pattern: RegExp | null } | null = null;

function patternFor(filter: string): RegExp | null {
  if (lastPattern?.filter !== filter) {
    lastPattern = { filter, pattern: runnablePattern(filter) };
  }
  return lastPattern.pattern;
}

/**
 * Predicate matching postings against an active `filters.account` value, using
 * the same rules as `toFilterQuery` and the ledger's `directive-filter.ts`:
 *
 * - A value with regex syntax runs as a case-insensitive unanchored regex
 *   (translating Fava/Python constructs, falling back to literal equality if
 *   invalid or past the limits in `pattern-complexity.ts`).
 * - A plain path from a ledger root matches that account and its descendants
 *   only (`^Assets:Cash(:|$)`).
 * - A bare component or non-root name matches any whole component run
 *   (`(^|:)Cash(:|$)`), never a longer sibling like `CashApp`.
 */
export function makeAccountMatcher(
  filter: string,
  roots: RootNames = {},
): (account: string) => boolean {
  if (ACCOUNT_REGEX_SYNTAX.test(filter)) {
    const search = foldForAccountMatch(filter);
    const pattern = patternFor(filter);
    return (account: string): boolean =>
      pattern
        ? pattern.test(foldCapitalSharpS(foldForAccountMatch(account)))
        : foldForAccountMatch(account) === search;
  }
  // A colon at either end is the component boundary on that side, as the
  // ledger's `makeComponentRunMatcher` reads it (w31-routine/481): wrapping
  // the run anyway asked for an empty component next to the colon.
  const folded = foldSharpS(foldForAccountMatch(filter));
  const escaped = escapeRegExp(folded);
  const before = isAnchoredRootAccount(filter, roots)
    ? "^"
    : folded.startsWith(":")
      ? ""
      : "(^|:)";
  const after = folded.endsWith(":") ? "" : "(:|$)";
  // Every character is escaped, so this has no repeats to limit.
  const pattern = new RegExp(`${before}${escaped}${after}`, "i");
  return (account: string): boolean =>
    pattern.test(foldSharpS(foldForAccountMatch(account)));
}
