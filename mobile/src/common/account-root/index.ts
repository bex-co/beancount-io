/**
 * Beancount's five root account types, and how to resolve the one that best
 * describes a directive.
 *
 * Account names are colon-separated and always anchored at one of these roots
 * (`Expenses:Food:Restaurant`, `Assets:Investments:Vanguard`, …), which makes
 * the root a reliable, offline signal for a row's icon.
 */
export type AccountRoot =
  "assets" | "liabilities" | "equity" | "income" | "expenses";

/**
 * Priority order used when a directive touches several roots. Expenses and
 * income win over the funding side, so a restaurant charge reads as an expense
 * rather than as the bank account it was paid from. A transfer between two
 * asset accounts falls through to `assets`.
 */
const ROOT_PRIORITY: AccountRoot[] = [
  "expenses",
  "income",
  "equity",
  "liabilities",
  "assets",
];

/**
 * A ledger's names for its roots (`option "name_expenses" "Gastos"`). A root
 * left out keeps Beancount's English name.
 */
export type RootNames = Partial<Record<AccountRoot, string>>;

/**
 * Resolve an account name to its root type.
 * @param account - Full account name, e.g. `Expenses:Food:Restaurant`.
 * @param roots - The ledger's renamed roots, so `Gastos:Comida` resolves to
 *   `expenses` on a ledger that names it so (w21/073).
 * @returns The lowercased root, or null when it is not one of the five.
 */
export function getAccountRoot(
  account: string,
  roots: RootNames = {},
): AccountRoot | null {
  if (!account) return null;
  const first = account.split(":")[0].trim();
  return (
    ROOT_PRIORITY.find((root) => {
      const renamed = roots[root];
      return renamed ? first === renamed : first.toLowerCase() === root;
    }) ?? null
  );
}

/**
 * Whether a budget may be on `account`: one under the ledger's own income or
 * expense root. On a card or a savings account the sign runs the other way and
 * the verdict read backwards (w21/304). Everything that can put an account on a
 * new budget asks this: the picker's list and a name typed into it, Open
 * Account, and the form as it takes the account (w23-routine/521).
 */
export function takesBudget(account: string, roots: RootNames = {}): boolean {
  const root = getAccountRoot(account, roots);
  return root === "income" || root === "expenses";
}

/**
 * Pick the root that best describes a directive from all the accounts it
 * touches, using {@link ROOT_PRIORITY}.
 * @param accounts - Every account on the directive (postings, or its own).
 * @returns The winning root, or null when none of them resolve.
 */
export function pickAccountRoot(
  accounts: string[],
  roots: RootNames = {},
): AccountRoot | null {
  if (!accounts?.length) return null;

  const present = new Set<AccountRoot>();
  for (const account of accounts) {
    const root = getAccountRoot(account, roots);
    if (root) present.add(root);
  }

  for (const root of ROOT_PRIORITY) {
    if (present.has(root)) return root;
  }
  return null;
}

/**
 * Order accounts by {@link ROOT_PRIORITY} so the categorization side (Expenses,
 * Income) comes before the funding side (Liabilities, Assets). Used to decide
 * which account to try first when matching a brand logo — the "target" account
 * wins over the account it was paid from. Accounts whose root does not resolve
 * sort last; ties keep their original order (stable).
 */
export function orderAccountsByRootPriority(
  accounts: string[],
  roots: RootNames = {},
): string[] {
  const rank = (account: string): number => {
    const root = getAccountRoot(account, roots);
    const idx = root ? ROOT_PRIORITY.indexOf(root) : -1;
    return idx === -1 ? ROOT_PRIORITY.length : idx;
  };
  return accounts
    .map((account, i) => ({ account, i, r: rank(account) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.account);
}
