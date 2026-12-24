import type {
  JournalPosting,
  JournalTransaction,
} from "@/common/types/journal";
import {
  absDecimalNumber,
  negateDecimalNumber,
  parseDecimalNumber,
  sumDecimalNumbers,
} from "@/common/lib/beancount/decimal-number";
import { foldLedgerAccountFilter } from "./account-search";
import { type CurrencyAmount, prioritizeCurrency } from "./currency-amount";
import { patternRefusal } from "./pattern-complexity";

export type TransactionSummaryKind =
  | "income"
  | "expense"
  | "transfer"
  | "mixed";

export type TransactionSummary = {
  kind: TransactionSummaryKind;
  amounts: CurrencyAmount[];
  accounts: string[];
  status: "cleared" | "pending" | "other";
};

function isAccountWithin(account: string, root: string): boolean {
  return account === root || account.startsWith(`${root}:`);
}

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

/** Characters that make a filter value a pattern rather than an account name. */
const REGEX_SYNTAX = /[.*+?^${}()|[\]\\]/;

/**
 * The Python-only spellings JavaScript reads as other text, translated the
 * way the ledger's `python-pattern.ts` (w31-routine/278) translates them so a value
 * the ledger honors selects the same postings here. `\A` and `\Z` are the
 * letters A and Z to `new RegExp` — `\AFood` selected `Expenses:AFood`,
 * which the ledger refuses — and `{,n}` is literal text, while `(?#…)`
 * comments and `(?x)` whitespace never reach the match. A scoped `(?i:…)`,
 * `(?s:…)` or `(?m:…)` is already a plain group here: the match ignores
 * case throughout, and account names hold no newlines for `s` or `m` to
 * change. Only outside a character class: Python refuses `[\A]`, so a value
 * the ledger honors never leans on one, and classes travel verbatim.
 *
 * A `(?x:…)` scoped group, octal escapes past `\377`, and the constructs
 * both engines refuse need the ledger's full parser; those still fall back
 * to literal equality below, as before.
 */
function translatePythonOnly(source: string): string {
  let rest = source;
  // A global `(?x)` (alone or with the no-op `i`, `m`, `s`) turns verbose
  // mode on for the rest; `(?i)` and friends without `x` keep today's path.
  const verbosePrefix = /^\(\?([imsx]*)\)/u.exec(rest);
  const verbose = verbosePrefix !== null && verbosePrefix[1].includes("x");
  if (verbosePrefix !== null && verbose)
    rest = rest.slice(verbosePrefix[0].length);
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
    // An escape travels whole: `\A` is only an anchor outside one, and an
    // escaped space or `#` stays literal in verbose mode.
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
      // In verbose mode an unescaped space or `#` comment never reaches
      // the match; both stay meaningful inside a class or an escape.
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
 * Compile a pattern the way the ledger does after folding: Fava accepts a few
 * Python-only constructs its `re` compiles, so translate the common ones
 * instead of degrading to literal equality. Throws when the pattern will not
 * compile even translated. Ported from the ledger's
 * `directive-filter.ts`; keep the two in step.
 */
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
      foldCapitalSharpS(foldLedgerAccountFilter(filter)),
    );
    const refusal = patternRefusal(pattern.source, pattern.flags, filter);
    return refusal === undefined ? pattern : null;
  } catch {
    return null;
  }
}

/** The last filter's pattern: every row of a journal asks for the same one. */
let lastPattern: { filter: string; pattern: RegExp | null } | null = null;

function patternFor(filter: string): RegExp | null {
  if (lastPattern?.filter !== filter) {
    lastPattern = { filter, pattern: runnablePattern(filter) };
  }
  return lastPattern.pattern;
}

/**
 * Does this account satisfy the account filter the reader typed?
 *
 * The search box accepts anything, and the ledger's own filter
 * (`foundation/rustledger/directive-filter.ts`) matches an account by a whole
 * run of components, case-insensitively — or, for a value written as a
 * pattern, by a case-insensitive unanchored regex, falling back to literal
 * equality when the pattern will not compile. Summarising with a plain
 * exact-or-subtree test disagreed with that: typing `Checking` returned the
 * right transactions but matched none of their postings, so every row lost its
 * amount while `Assets:US:BofA:Checking` worked.
 *
 * This is a deliberately small local copy of those two rules. Importing the
 * ledger package into the browser bundle would cost far more than it saves.
 * Both rules also port the ledger's search folds (full-width, Arabic-script
 * and Turkish i spellings), and the pattern branch its Python-only construct
 * translations, so a value the ledger honors selects the same postings
 * here. A pattern past the limits in `pattern-complexity.ts` is compared as
 * plain text, like one that will not compile: this helper has no error channel.
 */
export function makeAccountMatcher(
  filter: string,
): (account: string) => boolean {
  // A value written as a pattern keeps Fava's unanchored search; a plain
  // account name matches that account, its children, or a whole run of
  // components, case-insensitively — never a longer sibling (`Cash` must not
  // select `CashApp`) or a partial name. The same rule lives in the ledger's
  // `directive-filter.ts` (anchored for plain names in w21/113); the two
  // copies cannot import each other, so keep the alternatives in step.
  if (REGEX_SYNTAX.test(filter)) {
    const search = foldLedgerAccountFilter(filter);
    const pattern = patternFor(filter);
    return (account: string): boolean =>
      pattern
        ? pattern.test(foldCapitalSharpS(foldLedgerAccountFilter(account)))
        : foldLedgerAccountFilter(account) === search;
  }
  // Compared as a search is, so "Akaryakit" selects `Expenses:Akaryakıt`.
  // A colon at either end is the component boundary on that side, as the
  // ledger's `makeComponentRunMatcher` reads it (w31-routine/481): wrapping
  // the run anyway asked for an empty component next to the colon.
  const folded = foldSharpS(foldLedgerAccountFilter(filter));
  const before = folded.startsWith(":") ? "" : "(^|:)";
  const after = folded.endsWith(":") ? "" : "(:|$)";
  // Every character is escaped, so this has no repeats to limit.
  const component = new RegExp(`${before}${escapeRegExp(folded)}${after}`, "i");
  return (account: string): boolean =>
    component.test(foldSharpS(foldLedgerAccountFilter(account)));
}

/** A posting's units as the ledger's decimal, or null when it is not one. */
function postingDecimal(posting: JournalPosting): string | null {
  return parseDecimalNumber(String(posting.units.number));
}

/**
 * Each currency's exact total, as the ledger's decimals: doubles turned
 * +9007199254740993 − 9007199254740992 into 0 and hid the one-dollar net, and
 * cut a digit from large income (w4/1034). `value` stays for ordering.
 */
function sumPostings(
  postings: JournalPosting[],
  negate = false,
): CurrencyAmount[] {
  const totals = new Map<string, string[]>();
  for (const posting of postings) {
    const exact = postingDecimal(posting);
    if (exact === null) continue;
    totals.set(posting.units.currency, [
      ...(totals.get(posting.units.currency) ?? []),
      negate ? negateDecimalNumber(exact) : exact,
    ]);
  }
  return Array.from(totals, ([currency, amounts]) => {
    const exact = sumDecimalNumbers(amounts);
    return { currency, value: Number(exact), exact };
  }).filter((amount) => amount.value !== 0);
}

function uniqueAccounts(postings: JournalPosting[]): string[] {
  return Array.from(new Set(postings.map((posting) => posting.account)));
}

function getStatus(flag: string): TransactionSummary["status"] {
  if (flag === "*") return "cleared";
  if (flag === "!") return "pending";
  return "other";
}

export function summarizeTransaction({
  transaction,
  accountFilter,
  preferredCurrency,
  incomeRoot,
  expensesRoot,
}: {
  transaction: JournalTransaction;
  accountFilter: string;
  preferredCurrency: string;
  incomeRoot: string;
  expensesRoot: string;
}): TransactionSummary {
  const postings = transaction.postings ?? [];

  if (accountFilter) {
    const matchesFilter = makeAccountMatcher(accountFilter);
    const selected = postings.filter((posting) =>
      matchesFilter(posting.account),
    );
    const counterparties = postings.filter(
      (posting) => !matchesFilter(posting.account),
    );
    return {
      kind: "mixed",
      amounts: prioritizeCurrency(sumPostings(selected), preferredCurrency),
      accounts: uniqueAccounts(
        counterparties.length ? counterparties : selected,
      ),
      status: getStatus(transaction.flag),
    };
  }

  const expensePostings = postings.filter((posting) =>
    isAccountWithin(posting.account, expensesRoot),
  );
  const mixedExpense =
    expensePostings.length > 0 &&
    postings.some(
      (posting) =>
        isAccountWithin(posting.account, incomeRoot) ||
        (!isAccountWithin(posting.account, expensesRoot) &&
          posting.cost != null &&
          posting.units.currency !== posting.cost.currency),
    );
  // A payroll carries salary and its deductions; a sale carries a gain and its
  // commission. Costed purchases and loss sales can carry only expenses, whose
  // total is still just a fee or realized loss, not the transaction amount.
  // Say there are several postings and let the entry itself explain them.
  if (mixedExpense) {
    return {
      kind: "mixed",
      amounts: [],
      accounts: uniqueAccounts(postings),
      status: getStatus(transaction.flag),
    };
  }

  if (expensePostings.length > 0) {
    return {
      kind: "expense",
      amounts: prioritizeCurrency(
        sumPostings(expensePostings, true),
        preferredCurrency,
      ),
      accounts: uniqueAccounts(postings),
      status: getStatus(transaction.flag),
    };
  }

  const incomePostings = postings.filter((posting) =>
    isAccountWithin(posting.account, incomeRoot),
  );
  if (incomePostings.length > 0) {
    return {
      kind: "income",
      amounts: prioritizeCurrency(
        sumPostings(incomePostings, true),
        preferredCurrency,
      ),
      accounts: uniqueAccounts(postings),
      status: getStatus(transaction.flag),
    };
  }

  if (postings.length === 2) {
    const [first, second] = postings;
    const firstExact = postingDecimal(first);
    const secondExact = postingDecimal(second);
    if (
      first.units.currency === second.units.currency &&
      firstExact !== null &&
      secondExact !== null &&
      Math.abs(Number(sumDecimalNumbers([firstExact, secondExact]))) < 1e-9
    ) {
      const exact = absDecimalNumber(firstExact);
      return {
        kind: "transfer",
        amounts: [
          { currency: first.units.currency, value: Number(exact), exact },
        ],
        accounts: uniqueAccounts(postings),
        status: getStatus(transaction.flag),
      };
    }
  }

  return {
    kind: "mixed",
    amounts: [],
    accounts: uniqueAccounts(postings),
    status: getStatus(transaction.flag),
  };
}
