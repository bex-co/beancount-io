import {
  DirectiveType,
  unwrapFavaResponse,
  type FavaApiClient,
} from "@/foundation/fava";
import { editDistance } from "@/shared/edit-distance";
import { echoValue } from "@/shared/errors";
import { rootsOf } from "./account-matcher";

/**
 * The line a report carries when an account it was asked for is not in the
 * ledger (w31-routine/812).
 *
 * The ledger service answers such an account as it answers one that had no
 * postings: with no amounts. So `accountName=Expenses:Food:Grocery`, on a
 * ledger that has `Expenses:Food:Groceries`, read as nothing spent on food.
 * `bea report` says "No accounts match" above its zeros. The read still
 * answers, since a budget, or the expenses root on a new ledger, is asked for
 * before any account is there.
 */

/** Most accounts one line offers instead. */
const MOST_OFFERED = 3;

/**
 * The longest last part compared letter by letter, which takes time with the
 * square of its length for every account of the ledger.
 */
const LONGEST_COMPARED = 64;

interface Row {
  readonly balance: Readonly<Record<string, unknown>>;
  readonly account_balances?: Readonly<Record<string, unknown>>;
}

const isEmpty = (amounts: Row["account_balances"]) =>
  Object.keys(amounts ?? {}).length === 0;

/** An account's parts as they are compared: letter case and edge colons aside. */
const comparedParts = (name: string) =>
  name.normalize("NFKC").toLowerCase().split(":").filter(Boolean);

const sameName = (a: string, b: string) =>
  comparedParts(a).join(":") === comparedParts(b).join(":");

/** Every name, and every account above it: `Assets:Bank` needs no `open`. */
function withParents(names: Iterable<string>): Set<string> {
  const all = new Set<string>();
  for (const name of names) {
    for (let at = name.indexOf(":"); at !== -1; at = name.indexOf(":", at + 1))
      all.add(name.slice(0, at));
    all.add(name);
  }
  return all;
}

/**
 * How far apart two last parts are, in letters, or nothing when that is more
 * than a third of the longer one: `Grocery` is 3 from `Groceries`.
 */
function partDistance(a: string, b: string): number | undefined {
  if (a === b) return 0;
  const longer = Math.max(a.length, b.length);
  const allowed = longer > LONGEST_COMPARED ? 0 : Math.floor(longer / 3);
  if (allowed === 0 || Math.abs(a.length - b.length) > allowed)
    return undefined;
  const distance = editDistance(a, b);
  return distance > allowed ? undefined : distance;
}

/**
 * The accounts most like `asked`, the closest first: the same last part, then
 * one that is a slip away. Of two equally close, the one that shares more of
 * the parents comes first, so the same name in another case leads them all.
 */
export function closestAccounts(
  asked: string,
  names: Iterable<string>,
): string[] {
  const wanted = comparedParts(asked);
  const last = wanted.at(-1);
  if (last === undefined) return [];
  const close: { name: string; distance: number; shared: number }[] = [];
  for (const name of names) {
    const parts = comparedParts(name);
    const distance = partDistance(last, parts.at(-1) ?? "");
    if (distance === undefined) continue;
    const differs = parts.findIndex((part, at) => part !== wanted[at]);
    close.push({
      name,
      distance,
      shared: differs === -1 ? parts.length : differs,
    });
  }
  return close
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        b.shared - a.shared ||
        a.name.length - b.name.length ||
        (a.name < b.name ? -1 : 1),
    )
    .slice(0, MOST_OFFERED)
    .map(({ name }) => name);
}

function unknownAccountLine(asked: string, names: Iterable<string>): string {
  const closest = closestAccounts(asked, names);
  const last = closest.pop();
  const offered =
    last === undefined
      ? ""
      : ` Closest: ${closest.length > 0 ? `${closest.join(", ")} and ` : ""}${last}.`;
  return `No account matches ${echoValue(asked)}, so these totals are 0.${offered}`;
}

/**
 * One line for each of `account` and `accountName` that no account of the
 * ledger answers to, for a report whose `rows` came back without an amount.
 * With an amount in any row both found an account, so nothing more is read.
 *
 * An account is known when the ledger opens it, posts to it, or has one under
 * it, and the five roots always are. `accountName` is an exact name there.
 * `account` is a name, a part of one or a pattern, so the ledger service is
 * asked which entries it keeps: its rule, not a copy of it, decides.
 */
export async function unknownAccountWarnings(
  { reports }: Pick<FavaApiClient, "reports">,
  ledgerOwner: string,
  ledgerName: string,
  { account, accountName }: { account?: string; accountName?: string },
  rows: readonly Row[],
): Promise<string[]> {
  if (!account && !accountName) return [];
  if (!rows.every((r) => isEmpty(r.balance) && isEmpty(r.account_balances)))
    return [];
  const [options, accounts, postings, kept] = await Promise.all([
    unwrapFavaResponse(
      reports.getLedgerOptions(ledgerOwner, ledgerName),
      "get ledger options",
    ),
    unwrapFavaResponse(
      reports.getLedgerAccounts(ledgerOwner, ledgerName),
      "get ledger accounts",
    ),
    unwrapFavaResponse(
      reports.getLedgerPostingsPerAccount(ledgerOwner, ledgerName),
      "get ledger postings per account",
    ),
    account
      ? unwrapFavaResponse(
          reports.getLedgerEntriesCountPerType(ledgerOwner, ledgerName, {
            account,
          }),
          "get ledger entries by type",
        )
      : [],
  ]);
  const roots = rootsOf(options);
  const names = withParents([
    ...roots,
    ...Object.keys(accounts),
    ...postings.map((row) => row.account),
  ]);
  const unknown = new Set<string>();
  if (accountName && !names.has(accountName)) unknown.add(accountName);
  if (
    account &&
    !kept.some(
      ({ type, number }) =>
        number > 0 &&
        (type === DirectiveType.Open || type === DirectiveType.Transaction),
    ) &&
    !roots.some((root) => sameName(root, account))
  )
    unknown.add(account);
  return [...unknown].map((asked) => unknownAccountLine(asked, names));
}
