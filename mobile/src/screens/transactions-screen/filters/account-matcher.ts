import { getAccountRoot, type RootNames } from "../../../common/account-root";
import { foldArabicScript } from "../../../common/arabic-script-fold";
import { foldDottedI } from "../../../common/merchant-key";
import { foldWidth } from "../../../common/width-fold";

/** Characters that make an account filter a pattern rather than an account name. */
const ACCOUNT_REGEX_SYNTAX = /[.*+?^${}()|[\]\\]/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The letters Python's `casefold` spells with other letters — the fold
 * `bea`'s plain account filter compares with: ß and the capital sharp S
 * as "ss" (so `strasse` names `Assets:Straße` and `Assets:STRAẞE` there),
 * the Latin and Armenian ligatures as their letters (ﬀ is "ff", ﬃ is
 * "ffi"), the long s as "s" and the Kelvin sign as "k". JavaScript's `i`
 * flag folds none of these to their letters: a ligature matches neither
 * its letters nor is matched by them, and ſ and K fold from neither or
 * one side only. Plain names only: a regex value keeps Python `re`'s
 * reading, under which `ß` matches `ẞ` but never "ss", and no ligature
 * matches its letters. The ledger's copy is `foldCasefoldExpansions` in
 * `directive-filter.ts`; keep the three in step.
 */
const CASEFOLD_EXPANSIONS: Readonly<Record<string, string>> = {
  ß: "ss",
  ẞ: "ss",
  ſ: "s",
  "\u212A": "k",
  "\uFB00": "ff",
  "\uFB01": "fi",
  "\uFB02": "fl",
  "\uFB03": "ffi",
  "\uFB04": "ffl",
  "\uFB05": "st",
  "\uFB06": "st",
  "\uFB13": "\u0574\u0576",
  "\uFB14": "\u0574\u0565",
  "\uFB15": "\u0574\u056B",
  "\uFB16": "\u057E\u0576",
  "\uFB17": "\u0574\u056D",
  "\u0587": "\u0565\u0582",
};
const CASEFOLD_EXPANSION = /[ßẞſ\u212A\uFB00-\uFB06\uFB13-\uFB17\u0587]/gu;

function foldCasefoldExpansions(text: string): string {
  return text.replace(
    CASEFOLD_EXPANSION,
    (letter) => CASEFOLD_EXPANSIONS[letter]!,
  );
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
    return new RegExp(translatePythonOnly(pattern), "iu");
  } catch (originalError) {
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
    if (source === pattern) throw originalError;
    try {
      return new RegExp(source, [...flags].join(""));
    } catch {
      // Unicode mode refuses identity escapes the `i`-only reading took
      // as their letter (`\a` and friends); those keep the old reading.
      flags.delete("u");
      return new RegExp(source, [...flags].join(""));
    }
  }
}

/**
 * Predicate matching postings against an active `filters.account` value, using
 * the same rules as `toFilterQuery` and the ledger's `directive-filter.ts`:
 *
 * - A value with regex syntax runs as a case-insensitive unanchored regex
 *   (translating Fava/Python constructs, falling back to literal equality if
 *   invalid).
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
    let pattern: RegExp | null = null;
    try {
      pattern = compilePattern(search);
    } catch {
      pattern = null;
    }
    return (account: string): boolean =>
      pattern
        ? pattern.test(foldForAccountMatch(account))
        : foldForAccountMatch(account) === search;
  }
  // A colon at either end is the component boundary on that side, as the
  // ledger's `makeComponentRunMatcher` reads it (w31-routine/481): wrapping
  // the run anyway asked for an empty component next to the colon.
  const folded = foldCasefoldExpansions(foldForAccountMatch(filter));
  const escaped = escapeRegExp(folded);
  const before = isAnchoredRootAccount(filter, roots)
    ? "^"
    : folded.startsWith(":")
      ? ""
      : "(^|:)";
  const after = folded.endsWith(":") ? "" : "(:|$)";
  const pattern = new RegExp(`${before}${escaped}${after}`, "i");
  return (account: string): boolean =>
    pattern.test(foldCasefoldExpansions(foldForAccountMatch(account)));
}
