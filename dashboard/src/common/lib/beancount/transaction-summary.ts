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
 * `directive-filter.ts`; keep the two in step.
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
 * instead of degrading to literal equality. Returns null when the pattern
 * will not compile even translated. Ported from the ledger's
 * `directive-filter.ts`; keep the two in step.
 */
function compilePattern(pattern: string): RegExp | null {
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
 * here. It deliberately does not port the ledger's ReDoS refusal: this helper
 * has no error channel, and a refused pattern fails the journal load itself,
 * leaving no rows to summarize.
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
    let pattern: RegExp | null = null;
    try {
      pattern = compilePattern(search);
    } catch {
      pattern = null;
    }
    return (account: string): boolean =>
      pattern
        ? pattern.test(foldLedgerAccountFilter(account))
        : foldLedgerAccountFilter(account) === search;
  }
  // Compared as a search is, so "Akaryakit" selects `Expenses:Akaryakıt`.
  // A colon at either end is the component boundary on that side, as the
  // ledger's `makeComponentRunMatcher` reads it (w31-routine/481): wrapping
  // the run anyway asked for an empty component next to the colon.
  const folded = foldCasefoldExpansions(foldLedgerAccountFilter(filter));
  const before = folded.startsWith(":") ? "" : "(^|:)";
  const after = folded.endsWith(":") ? "" : "(:|$)";
  const component = new RegExp(`${before}${escapeRegExp(folded)}${after}`, "i");
  return (account: string): boolean =>
    component.test(foldCasefoldExpansions(foldLedgerAccountFilter(account)));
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
