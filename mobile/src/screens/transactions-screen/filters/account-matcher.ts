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

/**
 * Translate Python-only regex constructs the ledger accepts (`\A`, `\Z`,
 * `{,n}`, `(?#…)`, `(?i:…)`, `(?s:…)`, `(?m:…)`, global `(?x)`) so patterns
 * honored by the server select the same postings client-side.
 */
function translatePythonOnly(source: string): string {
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
      if (!inClass && (next === "A" || next === "Z")) {
        out += next === "A" ? "^" : "$";
      } else {
        out += char + next;
      }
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

function compilePattern(pattern: string): RegExp {
  try {
    return new RegExp(translatePythonOnly(pattern), "i");
  } catch (originalError) {
    let source = pattern;
    const flags = new Set(["i"]);
    const inlineFlags = source.match(/^\(\?([ims]+)\)/u);
    if (inlineFlags) {
      for (const flag of inlineFlags[1]) flags.add(flag);
      source = source.slice(inlineFlags[0].length);
    }
    source = translatePythonOnly(source);
    source = source
      .replace(/\(\?P<([A-Za-z_][A-Za-z0-9_]*)>/gu, "(?<$1>")
      .replace(/\(\?P=([A-Za-z_][A-Za-z0-9_]*)\)/gu, "\\k<$1>");
    if (source === pattern) throw originalError;
    return new RegExp(source, [...flags].join(""));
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
