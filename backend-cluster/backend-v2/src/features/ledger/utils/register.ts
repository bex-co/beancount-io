import { BadUserInputError, echoValue } from "@/shared/errors";
import { accountPredicate } from "./account-matcher";
import { resolveConversionTarget } from "./report-conversion";
import {
  DirectiveType,
  type AccountJournalClosingPublic,
  type AccountJournalEntryPublic,
  type JournalAmountPublic,
  type JournalBalancePublic,
  type JournalPostingPublic,
  type JournalTransactionPublic,
} from "@/foundation/fava";

/**
 * One account's register, mirroring `bea report register`
 * (`cli/src/bea_engine/report.py`).
 *
 * Rows come from the ledger's account journal read as a register — per-entry
 * change and running balance computed with Fava's own conversion — reshaped
 * to CLI-like rows. Rows are per entry, not per posting: a transaction's
 * subtree postings ride along in `postings`, sharing the entry's converted
 * change and balance, rather than interpolating balances the price map could
 * not price.
 *
 * A time window opens with the clamp's summaries, one per account, as the
 * CLI's does. Each counts its own account's legs only, not the plug it pairs
 * them with on the opening-balances account, so an equity register lists the
 * rows `bea` lists instead of running through amounts the account never held
 * (w31-routine/483, the CLI's w1/279).
 *
 * Each row is valued on its own date. When a quote moved the holdings after
 * the last row, one `closing` row, dated the as-of date (a window's last day,
 * else the ledger's last dated entry) and moving nothing, carries their value
 * then, so the register ends at the trial balance's figure, as the CLI's does
 * (w31-routine/483, the CLI's w22/m3/t002). None under `units`, `at_cost` or
 * `units_by_cost`, and none for an income or expenses register, a flow no
 * later quote revalues (w1/337).
 *
 * A balance assertion moves nothing, so its row has no postings: the
 * asserted figure is `asserted` (with the account it names), and a failed
 * one carries Fava's `diff_amount`, accumulated minus asserted, as
 * `difference` — the CLI's `asserted` / `difference` (w1/289).
 *
 * A posting's `cost` carries the lot's label (`{100 USD, "grant-1"}`), null
 * without one, which tells apart lots with the same cost and date, such as
 * two grants vested on one day (w1/409, the CLI's w1/407).
 */

/**
 * What a register's rows are, in the words REST, MCP and GraphQL publish
 * (w31-routine/483).
 */
export const REGISTER_ROWS_DESCRIPTION =
  "A row's `entry` is `transaction`, `balance` (an assertion, which moves nothing) or `closing`. A time window opens with one summary per account, as `bea report register` lists them: each counts its own account's legs only, not its plug on the opening-balances account, so an equity register never runs through amounts the account did not hold. Each row is valued on its own date; when a quote moved the holdings after the last row, a last `closing` row, dated the as-of date (the window's last day, else the ledger's last dated entry) and moving nothing, carries their value then, so the register ends at the trial balance's figure. There is none under `units`, `at_cost` or `units_by_cost`, and none for an income or expenses register, whose postings keep the value they had on their own dates.";

type RegisterMoney = { number: string; currency: string };

type RegisterPosting = {
  account: string;
  amount: RegisterMoney;
  cost: {
    number: string;
    currency: string;
    date: string;
    label: string | null;
  } | null;
};

type RegisterAssertion = RegisterMoney & { account: string };

export type RegisterRow = {
  date: string;
  entry: "transaction" | "balance" | "closing";
  payee: string | null;
  narration: string | null;
  postings: RegisterPosting[];
  change: Record<string, string>;
  balance: Record<string, string>;
  asserted: RegisterAssertion | null;
  difference: RegisterMoney | null;
};

export type RegisterResult = {
  account: string | null;
  rows: RegisterRow[];
};

/** Fava conversion modes the register's account-journal endpoint accepts. */
export const REGISTER_CONVERSION_MODES = [
  "at_cost",
  "at_value",
  "units_by_cost",
] as const;

/**
 * Resolve the conversion target: an explicit currency or Fava mode,
 * `units` for none, or the ledger's single operating currency when
 * omitted — the CLI's default. The journal honors every mode, so all
 * four travel; lists (`USD,EUR`) are refused, as the CLI takes one.
 */
export function resolveRegisterConversion(
  conversion: string | undefined,
  operatingCurrencies: string[],
): string | null {
  if (conversion !== undefined && conversion.includes(",")) {
    throw new BadUserInputError(
      `Unsupported conversion "${echoValue(conversion)}": pass one currency code, "units", at_cost, at_value, or units_by_cost.`,
    );
  }
  return resolveConversionTarget(
    conversion,
    operatingCurrencies,
    REGISTER_CONVERSION_MODES,
  );
}

/**
 * `fold_account`: the key two account names share when a filter matches
 * them — NFC, the Turkish `İ` and `ı` read as `i`, then case-folded as
 * near as JavaScript gets to Python's `casefold`. `toLowerCase` spells
 * `İ` as `i` and a combining dot, so `assets:istanbul` never named
 * `Assets:İstanbul` (w31-routine/316, the CLI's w5/1034), and it spells
 * the capital sharp `ẞ` as `ß` where `casefold` spells it `ss`, so
 * `assets:strasse` never named `Assets:STRAẞE` either.
 */
function foldAccount(name: string): string {
  const turkish = name
    .normalize("NFC")
    .replace(/[\u0130\u0131]/gu, "i")
    .replace(/\u1e9e/gu, "ss");
  return turkish
    .toUpperCase()
    .toLowerCase()
    .replaceAll("i\u0307", "i")
    .normalize("NFC");
}

/**
 * The one subtree `pattern` names, or null when it spans several —
 * `_register_root` verbatim. `active` is the sorted accounts with
 * postings or balance assertions the pattern matches; `matched` is every
 * account it matches that has an entry in the period, an `open` included.
 * A literal path resolves through the candidate rule, a true regex to the
 * outermost matched account holding every active one, so a parent with no
 * postings of its own is still the root (w31-routine/316, the CLI's w5/1034).
 */
export function resolveRegisterRoot(
  pattern: string,
  active: readonly string[],
  matched: readonly string[] = active,
): string | null {
  if (active.length === 0) return null;
  const depth = pattern.split(":").length;
  const candidate = active[0]!.split(":").slice(0, depth).join(":");
  if (
    foldAccount(candidate) === foldAccount(pattern) &&
    active.every(
      (name) => name === candidate || name.startsWith(`${candidate}:`),
    )
  ) {
    return candidate;
  }
  const roots = matched.filter((name) =>
    active.every((other) => other === name || other.startsWith(`${name}:`)),
  );
  if (roots.length === 0) return null;
  return roots.reduce((outer, name) =>
    name.split(":").length < outer.split(":").length ? name : outer,
  );
}

/**
 * Whether the pattern resolves, and what it resolves to. `entryAccounts`
 * names the accounts the period's other entries name (an `open`, a
 * `close`, a note, a document, a pad): with no posting or assertion of
 * their own they never make the register ambiguous, but one can be its
 * root, as in `bea report register`.
 */
export function selectRegisterRoot(
  pattern: string,
  postingAccounts: readonly string[],
  balanceAccounts: readonly string[],
  entryAccounts: readonly string[],
  roots: readonly string[],
): string | null {
  const matches = accountPredicate(pattern, roots, [
    ...postingAccounts,
    ...balanceAccounts,
    ...entryAccounts,
  ]);
  const active = [...new Set([...postingAccounts, ...balanceAccounts])]
    .filter((name) => matches(name))
    .sort();
  const matched = [...new Set([...active, ...entryAccounts])]
    .filter((name) => matches(name))
    .sort();
  const root = resolveRegisterRoot(
    pattern,
    active.length > 0 ? active : matched,
    matched,
  );
  if (active.length > 0 && root === null) {
    throw new BadUserInputError(
      `Register needs one account; '${echoValue(pattern)}' matches several: ${active.join(", ")}. Name one account to list.`,
    );
  }
  return root;
}

function mapAmount(amount: JournalAmountPublic): RegisterMoney {
  return { number: amount.number, currency: amount.currency };
}

function mapPosting(posting: JournalPostingPublic): RegisterPosting {
  return {
    account: posting.account,
    amount: mapAmount(posting.units),
    cost:
      posting.cost === undefined || posting.cost === null
        ? null
        : {
            number: posting.cost.number,
            currency: posting.cost.currency,
            date: posting.cost.date,
            label: posting.cost.label ?? null,
          },
  };
}

function isSubtree(root: string, name: string): boolean {
  return name === root || name.startsWith(`${root}:`);
}

/**
 * Journal items, newest-first, to register rows, oldest-first. Each row
 * keeps the entry's converted change and running balance and the
 * subtree postings behind them; entries outside transaction/balance
 * cannot occur (the journal call filters kinds) and are skipped
 * defensively. `closing`, the journal's as-of valuation when it differs
 * from the last row's balance, becomes the last row.
 */
export function mapRegisterRows(
  items: readonly AccountJournalEntryPublic[],
  root: string,
  closing: AccountJournalClosingPublic | null = null,
): RegisterRow[] {
  const rows: RegisterRow[] = [];
  for (const item of [...items].reverse()) {
    const entry = item.entry;
    if (entry.directive_type === DirectiveType.Transaction) {
      const transaction = entry as JournalTransactionPublic;
      rows.push({
        date: transaction.date,
        entry: "transaction",
        payee: transaction.payee ?? null,
        narration: transaction.narration ?? null,
        postings: transaction.postings
          .filter((posting) => isSubtree(root, posting.account))
          .map(mapPosting),
        change: { ...item.change },
        balance: { ...item.balance },
        asserted: null,
        difference: null,
      });
    } else if (entry.directive_type === DirectiveType.Balance) {
      const balance = entry as JournalBalancePublic;
      rows.push({
        date: balance.date,
        entry: "balance",
        payee: null,
        narration: null,
        postings: [],
        change: { ...item.change },
        balance: { ...item.balance },
        asserted: { account: balance.account, ...mapAmount(balance.amount) },
        difference:
          balance.diff_amount === undefined || balance.diff_amount === null
            ? null
            : mapAmount(balance.diff_amount),
      });
    }
  }
  if (closing !== null && rows.length > 0) {
    rows.push({
      date: closing.date,
      entry: "closing",
      payee: null,
      narration: null,
      postings: [],
      change: {},
      balance: { ...closing.balance },
      asserted: null,
      difference: null,
    });
  }
  return rows;
}
