import { Script } from "node:vm";
import type { BeancountOptionsPublic } from "@/foundation/fava";
import { BadUserInputError, echoValue } from "@/shared/errors";
import { MAX_PATTERN_LENGTH, patternRefusal } from "./pattern-complexity";
import {
  PATTERN_FLAGS,
  PythonPatternError,
  translatePythonPattern,
  UnsupportedPatternError,
} from "./python-pattern";

/**
 * `bea report --account`'s matcher, mirroring Fava's `account_predicate`
 * (`cli/src/fava/core/filters.py`, Beancount.io changes included).
 *
 * A value spelled as an account name — a ledger root, or a name a ledger can
 * have open (`isLedgerAccountName`) — matches that account and its
 * descendants, anchored at the start, so `Expenses:Food` never picks up
 * its prefix sibling `Expenses:FoodTruck`. Anything else is searched as
 * Python's `re.compile(value, re.IGNORECASE).search` searches, through
 * `python-pattern.ts`, this package's copy of the ledger service's port
 * (w31-routine/280): `\w`, `\b` and `\d` know every script, `\A` and `\Z` are the
 * ends of the name, `{,3}`, `(?i)` and `(?P<n>…)` compile, and `izmir` finds
 * `Assets:Banka:İzmir`. An absent filter matches everything.
 *
 * `bea report` still searches for a name only the hosted engine loads, such
 * as `Expenses:食物`: stock Beancount refuses it, so no ledger the CLI reads
 * without an error has it open. Here a ledger can, and the search added
 * `Expenses:食物费` to its figures (w23-routine/583).
 *
 * A value Python's `re` refuses is the caller's bad input, as in `bea report`
 * (`_invalid_pattern`), where Fava compares it as plain text and silently
 * misses every account; so is a construct the port cannot match as Python
 * does, by name.
 *
 * A pattern runs on the API process's one thread, against every account a
 * read checks, so it is held to the ledger service's limits on the journal's
 * and the statements' `account` (`pattern-complexity.ts`, this package's copy)
 * and refused in their words: longer than 256 characters, before it is
 * translated, or one whose repeats can read a name more than one way, such as
 * `(.|.)*Z`, whose time doubled with each character of a name (w31-routine/387).
 * One within them has {@link MATCH_CPU_MS} for all the names of a read.
 */

/**
 * The processor time one read may spend matching its accounts against a
 * pattern. An ordinary one takes 1–2 ms for 5,000 names. Elapsed time cannot
 * tell a slow pattern from a busy server: beside 16 other processes on one
 * core, up to 131 ms passed during such a match (w31-routine/682).
 */
const MATCH_CPU_MS = 50;

/**
 * How long one run may take before the processor time is checked, and how many
 * runs a read gets. So a pattern that never ends holds the thread for about
 * 100 ms on an idle server, and for about a second at most on a busy one.
 */
const MATCH_RUN_MS = 100;
const MAX_MATCH_RUNS = 10;

/**
 * Run through `node:vm` only for its timeout, which interrupts a regular
 * expression; the pattern and the names are values, never script source.
 */
const MATCH_NAMES = new Script("names.filter((name) => search.test(name))");

const TYPE = "[\\p{Lu}][\\p{L}\\p{Nd}\\-]*";
const NAME = "[\\p{Lu}\\p{Nd}][\\p{L}\\p{Nd}\\-]*";

/**
 * Beancount `account.ACCOUNT_RE`, unanchored at the end, as the grammar
 * matches a token.
 */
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
 * which loads as part of an account, is no leaf an option takes (w31-routine/214).
 */
export function isValidLeaf(value: string): boolean {
  return value.split(":").every((part) => COMPONENT_RE.test(part));
}

/**
 * Whitespace and control/format characters (`\p{C}`), except Persian/Indic
 * ZWNJ (`\u200c`) and ZWJ (`\u200d`), matching `entry-tokens.ts` (w21/649,
 * w31-routine/081). Refuses invisible format characters like ZWSP (`\u200b`), soft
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
 * letter (`Lu`, `Lt`, `Lo`), then a first component and any later ones, each
 * starting as given and continuing with `ACCOUNT_CHAR`s (w31-routine/081).
 */
const accountToken = (firstComponent: string, laterComponent: string) => {
  const rest = `(?:${ACCOUNT_CHAR.source})*`;
  return new RegExp(
    `^[\\p{Lu}\\p{Lt}\\p{Lo}]${rest}:${firstComponent}${rest}(?::${laterComponent}${rest})*$`,
    "u",
  );
};

/**
 * The account token a write may open, whole: a component starts with `Lu`,
 * `Lt`, `Lo`, or a digit 0-9. At any other character the engine ended the
 * account before 0.25, so `open Assets:Bank:۱۲۳۴` opened `Assets:Bank`
 * (w31-routine/212).
 */
const ACCOUNT_TOKEN_RE = accountToken(
  "[\\p{Lu}\\p{Lt}\\p{Lo}0-9]",
  "[\\p{Lu}\\p{Lt}\\p{Lo}0-9]",
);

/**
 * An account token as a ledger may hold it written, since the hosted engine
 * reads it: the first component may also start with another script's digit
 * (`Nd`), and a later one with any non-ASCII character, as in stock Beancount
 * (`Assets:Bank:épargne`, `Assets:Cash:🍕`). `entry-tokens.ts` in the ledger
 * service takes the same names, and its `kept-behaviour.ts` holds the engine
 * to them (w23-routine/583).
 */
const WRITTEN_ACCOUNT_TOKEN_RE = accountToken(
  "[\\p{Lu}\\p{Lt}\\p{Lo}\\p{Nd}]",
  `(?:[A-Z0-9]|${WIDE})`,
);

const accountNameRule = (components: string) =>
  `Join a root and its components with colons (Expenses:Food:日本). The root is a capital letter followed by letters, digits or hyphens; ${components}. ASCII inside a component is limited to letters, digits and hyphens, and a name holds no spaces or control characters.`;

/**
 * What {@link loadsAsAccount} asks of a name, as a refusal states it: every
 * write that makes an account asks it (setup, and the new name of a rename),
 * so that stock Beancount still loads the ledger (w31-routine/252).
 */
export const ACCOUNT_NAME_RULE = accountNameRule(
  "the first component starts with a capital letter or a digit 0–9; each later component starts with an uppercase or titlecase letter, a caseless letter (such as CJK or Arabic), or a digit 0–9",
);

/** What {@link isLedgerAccountName} asks of a name, as a refusal states it. */
export const LEDGER_ACCOUNT_NAME_RULE = accountNameRule(
  "the first component starts with an uppercase or titlecase letter, a caseless letter (such as CJK or Arabic), or a digit; each later component starts with a capital letter A–Z, a digit, or any non-ASCII character",
);

/**
 * Whether `value` is one account token whose components start as a write may
 * open them. The hosted engine loads every such name, so a ledger can hold
 * `Expenses:日本`, which stock Beancount refuses; a write that makes an
 * account asks {@link loadsAsAccount}.
 */
export function lexesAsAccount(value: string): boolean {
  return !NOT_IN_A_NAME.test(value) && ACCOUNT_TOKEN_RE.test(value);
}

/**
 * Whether a ledger can hold `value` as one written account token: one
 * {@link lexesAsAccount} takes, or one with a component that starts with
 * another script's digit (`Assets:Bank:۱۲۳۴`) or a later one that starts with
 * any other non-ASCII character (`Assets:Bank:épargne`). No write opens the
 * rest (w31-routine/212).
 */
export function writtenAsAccount(value: string): boolean {
  return !NOT_IN_A_NAME.test(value) && WRITTEN_ACCOUNT_TOKEN_RE.test(value);
}

/**
 * Whether a ledger can have an account named `value`: what is asked of an
 * account that is not being opened (a receipt's, a bank import's or mapping's,
 * a read's `account`). It takes `Expenses:食物` and `Assets:Bank:épargne`,
 * since a ledger that opens them loads with no error (w23-routine/581,
 * w23-routine/583). Whether this ledger opens it is not known here: the
 * ledger service refuses an entry on an account that is not open, whatever
 * its name.
 */
export function isLedgerAccountName(value: string): boolean {
  return (
    writtenAsAccount(value) && isValidRoot(value.slice(0, value.indexOf(":")))
  );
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

/** The five account roots, under the names the ledger's options give them. */
export function rootsOf(
  options: Pick<
    BeancountOptionsPublic,
    | "name_assets"
    | "name_liabilities"
    | "name_equity"
    | "name_income"
    | "name_expenses"
  >,
): string[] {
  return [
    options.name_assets,
    options.name_liabilities,
    options.name_equity,
    options.name_income,
    options.name_expenses,
  ].filter((root): root is string => typeof root === "string");
}

/**
 * Whether the value is spelled as an account name: one of the ledger's roots,
 * or a name a ledger can have open. The spelling alone decides, so
 * `Expenses:食` names an account and finds no `Expenses:食物`, as
 * `Expenses:Foo` finds no `Expenses:Food`. The names a read holds cannot
 * decide it: an open account with no entry in the register's period, no
 * posting (holdings) or none beside a lot (capital gains) is not among them,
 * and the value would then search and answer with another account's figures.
 */
export function isAccountSpelling(
  value: string,
  roots: readonly string[],
): boolean {
  return roots.includes(value) || isLedgerAccountName(value);
}

/**
 * The search an `account` value that is no account name runs. A value
 * Python's `re` refuses — `_invalid_pattern` — or one the port cannot match as
 * Python does is the caller's bad input: matched as plain text instead, it
 * silently misses accounts. So is one past the ledger service's limits.
 */
function accountSearch(pattern: string): RegExp {
  if ([...pattern].length > MAX_PATTERN_LENGTH) {
    throw new BadUserInputError(
      `Account filter exceeds ${MAX_PATTERN_LENGTH} characters`,
      "account",
    );
  }
  let source: string;
  try {
    source = translatePythonPattern(pattern);
  } catch (error) {
    if (error instanceof UnsupportedPatternError) {
      throw new BadUserInputError(`Account filter ${error.message}`, "account");
    }
    // A value nested deeper than the stack allows is refused by its length.
    if (!(error instanceof PythonPatternError)) throw error;
    throw new BadUserInputError(
      `Invalid account filter '${echoValue(pattern)}': ${error.message}. Pass a parent account such as Expenses:Food, or a regular expression such as 'Expenses:(Food|Rent)' or '.*Food.*'.`,
      "account",
    );
  }
  let search: RegExp;
  try {
    search = new RegExp(source, PATTERN_FLAGS);
  } catch {
    // Python compiles it, so no other reading would match as `bea report` does.
    throw new BadUserInputError(
      "Account filter cannot be matched as Python's re reads it",
      "account",
    );
  }
  const refusal = patternRefusal(source, search.flags, pattern);
  if (refusal !== undefined) {
    throw new BadUserInputError(`Account filter is ${refusal}`, "account");
  }
  return search;
}

/**
 * Refuse an `account` value before a read fetches anything: one
 * {@link accountPredicate} would refuse. An account spelling within the
 * length limit is always accepted.
 */
export function assertValidAccountPattern(pattern: string): void {
  accountSearch(pattern);
}

/**
 * The `names` that `search` finds, within one {@link MATCH_CPU_MS}. A run that
 * times out with less than that spent was kept waiting by other processes, so
 * it runs again.
 */
function searchNames(search: RegExp, names: readonly string[]): string[] {
  const start = process.threadCpuUsage();
  for (let run = 1; run <= MAX_MATCH_RUNS; run++) {
    try {
      return MATCH_NAMES.runInNewContext(
        { search, names },
        { timeout: MATCH_RUN_MS },
      ) as string[];
    } catch (error) {
      // By code: the error may belong to another realm than this module's.
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw error;
    }
    const { user, system } = process.threadCpuUsage(start);
    if ((user + system) / 1000 >= MATCH_CPU_MS) break;
  }
  throw new BadUserInputError(
    "Account filter takes too long to match this ledger's accounts. Pass a parent account such as Expenses:Food, or a simpler regular expression.",
    "account",
  );
}

/**
 * `account_predicate`: whether an account name satisfies an `--account`
 * filter. `names` holds every name the read will ask about, and a pattern is
 * matched against them here, once: call this once per read and share the
 * result, so the read has one time budget.
 */
export function accountPredicate(
  pattern: string | undefined,
  roots: readonly string[],
  names: Iterable<string>,
): (name: string) => boolean {
  if (!pattern) return () => true;
  const search = accountSearch(pattern);
  if (isAccountSpelling(pattern, roots)) {
    const prefix = `${pattern}:`;
    return (name) => name === pattern || name.startsWith(prefix);
  }
  const found = new Set(searchNames(search, [...new Set(names)]));
  return (name) => found.has(name);
}
