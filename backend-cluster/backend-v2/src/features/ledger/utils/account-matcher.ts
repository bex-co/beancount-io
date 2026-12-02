import { BadUserInputError } from "@/shared/errors";

/**
 * `bea report --account`'s matcher, mirroring Fava's `account_predicate`
 * (`cli/src/fava/core/filters.py`, Beancount.io changes included).
 *
 * A value spelled as an account name — beancount-valid, a ledger root, or
 * loader-accepted (non-Latin leaves) — matches that account and its
 * descendants, anchored at the start, so `Expenses:Food` never picks up
 * its prefix sibling `Expenses:FoodTruck`. Anything else is a
 * case-insensitive regex search, falling back to literal equality when
 * the pattern does not compile. An absent filter matches everything.
 *
 * Two deliberate divergences from the Python original: exotic
 * Python-only regex syntax (`(?P<…>`, `\A`, `\Z`) does not compile in
 * JavaScript and falls back to equality, and the loader-acceptance check
 * restates the beancount lexer's account token (`lexesAsAccount`) rather
 * than running it, refusing the spaces and controls the lexer would take.
 */

const TYPE = "[\\p{Lu}][\\p{L}\\p{Nd}\\-]*";
const NAME = "[\\p{Lu}\\p{Nd}][\\p{L}\\p{Nd}\\-]*";

/** Beancount `account.ACCOUNT_RE`, fullmatched by `is_valid`. */
const ACCOUNT_RE = new RegExp(`^(?:${TYPE})(?::${NAME})+$`, "u");

/** The same pattern unanchored at the end, as the grammar matches a token. */
const ACCOUNT_PREFIX_RE = new RegExp(`^(?:${TYPE})(?::${NAME})+`, "u");

const ROOT_RE = new RegExp(`^${TYPE}$`, "u");
const COMPONENT_RE = new RegExp(`^${NAME}$`, "u");

/** Beancount `account.is_valid_root`: how `option "name_equity"` checks its value. */
export function isValidRoot(value: string): boolean {
  return ROOT_RE.test(value);
}

/**
 * Beancount `account.is_valid_leaf`: how `option "account_current_earnings"`
 * and the other account-leaf options check their value. Every component
 * starts with an uppercase letter or a decimal digit, so `Earnings:日本`,
 * which loads as part of an account, is no leaf an option takes (w31/214).
 */
export function isValidLeaf(value: string): boolean {
  return value.split(":").every((part) => COMPONENT_RE.test(part));
}

/**
 * Whitespace and control/format characters (`\p{C}`), except Persian/Indic
 * ZWNJ (`\u200c`) and ZWJ (`\u200d`), matching `entry-tokens.ts` (w21/649,
 * w31/081). Refuses invisible format characters like ZWSP (`\u200b`), soft
 * hyphen (`\u00ad`), and bidi overrides while allowing ZWNJ/ZWJ inside a
 * component.
 */
const NOT_IN_A_NAME = /(?![\u200c\u200d])[\s\p{C}]/u;

/**
 * A non-ASCII continuation character inside an account token. Excludes
 * whitespace, controls (`\p{Cc}`), and format characters (`\p{Cf}`) other
 * than ZWNJ/ZWJ. Kept free of `\p{Cs}` so single-code-unit boundary checks
 * in `account-rename.ts` treat astral characters (surrogate pairs) as part
 * of the token; unpaired surrogates are still refused by `NOT_IN_A_NAME`.
 */
const WIDE = "(?:[^\\p{ASCII}\\s\\p{Cc}\\p{Cf}]|[\\u200c\\u200d])";

/** One character of an account token: ASCII letters, digits and `-`, or `WIDE`. */
export const ACCOUNT_CHAR = new RegExp(`[A-Za-z0-9-]|${WIDE}`, "u");

/**
 * An account token whose root starts with an uppercase, titlecase, or caseless
 * letter (`Lu`, `Lt`, `Lo`), then one or more `:` components each starting
 * with a character of `componentStart`, each continuing with ASCII letters,
 * digits and `-` or a non-ASCII continuation character (w31/081).
 */
const accountToken = (componentStart: string) =>
  new RegExp(
    `^[\\p{Lu}\\p{Lt}\\p{Lo}](?:[A-Za-z0-9-]|${WIDE})*(?::[${componentStart}](?:[A-Za-z0-9-]|${WIDE})*)+$`,
    "u",
  );

/**
 * The rustledger lexer's account token, whole: a component starts with `Lu`,
 * `Lt`, `Lo`, or a digit 0-9. At any other decimal digit (`١`, `۱`, `１`,
 * `२`) the engine ends the account, so `open Assets:Bank:۱۲۳۴` opened
 * `Assets:Bank` (w31/212).
 */
const ACCOUNT_TOKEN_RE = accountToken("\\p{Lu}\\p{Lt}\\p{Lo}0-9");

/**
 * An account token as a ledger may hold it written: a component may also
 * start with any decimal digit (`Nd`), which stock Beancount loads and the
 * hosted engine cannot read.
 */
const WRITTEN_ACCOUNT_TOKEN_RE = accountToken("\\p{Lu}\\p{Lt}\\p{Lo}\\p{Nd}");

/**
 * What {@link loadsAsAccount} asks of a name, as a refusal states it: every
 * write that names a new account asks it (setup, rename, receipt, bank), as
 * the hosted check reports a name stock refuses on each line (w31/251,
 * w31/252).
 */
export const ACCOUNT_NAME_RULE =
  "Join a root and its components with colons (Expenses:Food:日本). The root is a capital letter followed by letters, digits or hyphens; the first component starts with a capital letter or a digit 0–9; each later component starts with an uppercase or titlecase letter, a caseless letter (such as CJK or Arabic), or a digit 0–9. ASCII inside a component is limited to letters, digits and hyphens, and a name holds no spaces or control characters.";

/**
 * Whether the lexer reads `value` as one account token. The hosted engine
 * loads every such name, so a ledger can hold `Expenses:日本`, which stock
 * Beancount refuses and the hosted check reports (w31/251); a write asks
 * {@link loadsAsAccount}.
 */
export function lexesAsAccount(value: string): boolean {
  return !NOT_IN_A_NAME.test(value) && ACCOUNT_TOKEN_RE.test(value);
}

/**
 * Whether a ledger can hold `value` as one written account token: one the
 * lexer reads, or one with a component that starts with another script's
 * digit (`Assets:Bank:۱۲۳۴`). Stock Beancount loads the second kind and the
 * hosted engine cannot read it, so it is never written; renaming it to a name
 * the engine reads is how a ledger gets rid of it (w31/212).
 */
export function writtenAsAccount(value: string): boolean {
  return !NOT_IN_A_NAME.test(value) && WRITTEN_ACCOUNT_TOKEN_RE.test(value);
}

/**
 * `_loads_as_account`: whether stock Beancount loads `value` as an account,
 * its root aside (roots are ledger options). The lexer reads one token and
 * the grammar matches the account pattern at its start without anchoring
 * the end, so `Expenses:Food:日本` loads although `is_valid` refuses it,
 * while `Expenses:日本` does not.
 */
export function loadsAsAccount(value: string): boolean {
  return lexesAsAccount(value) && ACCOUNT_PREFIX_RE.test(value);
}

/**
 * Whether the value is spelled as an account name: beancount-valid, one
 * of the ledger's roots, or loader-accepted like a non-Latin leaf.
 */
export function isAccountSpelling(
  value: string,
  roots: readonly string[],
): boolean {
  if (ACCOUNT_RE.test(value)) return true;
  if (roots.includes(value)) return true;
  return loadsAsAccount(value);
}

/**
 * Refuse a pattern that is neither an account spelling nor a compilable
 * regular expression — `_invalid_pattern`: without this the match below
 * falls back to equality and silently misses accounts.
 */
export function assertValidAccountPattern(pattern: string): void {
  try {
    new RegExp(pattern);
  } catch (error) {
    const reason =
      error instanceof Error && error.message !== ""
        ? error.message
        : "cannot be compiled";
    throw new BadUserInputError(
      `Invalid account filter '${pattern}': ${reason}. Pass a parent account such as Expenses:Food, or a regular expression such as 'Expenses:(Food|Rent)'.`,
    );
  }
}

/** Whether one account name satisfies an `--account` filter. */
export function matchesAccountPattern(
  pattern: string | undefined,
  name: string,
  roots: readonly string[],
): boolean {
  if (!pattern) return true;
  if (isAccountSpelling(pattern, roots)) {
    return name === pattern || name.startsWith(`${pattern}:`);
  }
  try {
    return new RegExp(pattern, "i").test(name);
  } catch {
    return name === pattern;
  }
}
