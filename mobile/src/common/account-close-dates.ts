import { foldArabicScript } from "./arabic-script-fold";
import { foldCase } from "./case-fold";
import { foldWidth } from "./width-fold";
/**
 * Which accounts a new posting may use on a given date (w21/045).
 *
 * The posting pickers listed every declared account, closed ones included, so
 * a paid-off card could be picked and the save refused only at Done: "Posting
 * to inactive account … (closed on …)". An account closed on or after the
 * entry's date still takes it — Beancount sorts a `close` after same-day
 * transactions, which rustledger confirms — so a back-dated entry can use an
 * account that was open that day.
 *
 * Free of `@/` imports so the jest-lite runner can require it.
 */

/** One `open` of an account, and the `close` that ends it, when one does. */
type AccountSpan = { openedAt?: string; closedAt?: string };

/**
 * Close date per account, from `getLedgerAccountDirectives`. It also carries
 * each account's open date (`openedOn`) when the read supplied one, so every
 * caller that asks whether an account takes an entry also hears that it was
 * not opened until later (w21/229).
 *
 * An account opened again after its close has a row for each `open`. Both maps
 * hold its last one, which says whether it stays open; `earlier` holds the
 * others, latest first. Ask `datesOn` for the dates that count on a day: read
 * as one open and one close, such an account was closed for good, and no entry
 * could be put on it (w23-routine/542).
 */
export type CloseDates = ReadonlyMap<string, string> & {
  readonly openedOn?: ReadonlyMap<string, string>;
  readonly earlier?: ReadonlyMap<string, readonly AccountSpan[]>;
};

export function closeDatesOf(
  directives:
    | readonly {
        account: string;
        closedAt?: string | null;
        openedAt?: string | null;
      }[]
    | null
    | undefined,
): CloseDates {
  const spans = new Map<string, AccountSpan[]>();
  for (const { account, closedAt, openedAt } of directives ?? []) {
    const span = {
      openedAt: openedAt?.slice(0, 10),
      closedAt: closedAt?.slice(0, 10),
    };
    spans.set(account, [...(spans.get(account) ?? []), span]);
  }
  const dates = new Map<string, string>();
  const opened = new Map<string, string>();
  const earlier = new Map<string, readonly AccountSpan[]>();
  for (const [account, rows] of spans) {
    const [last, ...others] = rows.sort((a, b) =>
      (b.openedAt ?? "").localeCompare(a.openedAt ?? ""),
    );
    if (last?.closedAt) dates.set(account, last.closedAt);
    if (last?.openedAt) opened.set(account, last.openedAt);
    if (others.length > 0) earlier.set(account, others);
  }
  return Object.assign(dates, { openedOn: opened, earlier });
}

/** Every open of `account`, latest first. */
function spansOf(account: string, closeDates: CloseDates): AccountSpan[] {
  const last: AccountSpan = {
    openedAt: closeDates.openedOn?.get(account),
    closedAt: closeDates.get(account),
  };
  return [last, ...(closeDates.earlier?.get(account) ?? [])];
}

/**
 * The dates `account` goes by on `day`: its latest open up to then and the
 * close that ends that one, or its first open when all of them are later.
 */
export function datesOn(
  account: string,
  day: string,
  closeDates: CloseDates,
): AccountSpan {
  const spans = spansOf(account, closeDates);
  return (
    spans.find(({ openedAt }) => openedAt === undefined || openedAt <= day) ??
    spans[spans.length - 1]!
  );
}

/**
 * Whether a budget that ends on `endsOn` (`budgetEndsOn`) has ended by
 * `today`. Its card offers no Update then: an Update writes a budget dated
 * today, and a budget dated on the close is refused — by `bea add custom`
 * (w1/467) and the hosted writes (w1/468), "closed on or before the budget's
 * date" — as the dashboard card hides it (w1/471). The close date itself stays
 * live for entries and display — the account takes same-day entries and Home
 * keeps listing the group — so `closedBefore` and the Add form's date gate
 * (`closedBeforeDate`) still count it as open (w21/624).
 */
export function budgetHasEnded(
  endsOn: string | undefined,
  today: string,
): boolean {
  return endsOn !== undefined && endsOn <= today;
}

/**
 * The day a budget on `account` ends: the latest close among the accounts the
 * ledger opens at or under it, once every one of them is closed, else
 * undefined — `bea report budget`'s `budget_end` (w1/469), as the dashboard's
 * `budgetEnd` reads it (w1/470). The budget's actuals roll up every
 * descendant, and Beancount refuses postings only to the closed account
 * itself, so a parent closed when it was split into open children keeps taking
 * spending and its budget runs on (w21/486); and a parent the ledger never
 * opens itself — no directive of its own, only its children's — ends with the
 * last of them, while an account with nothing opened at or under it has no
 * end. Without a declared-account list the descendants are not known and the
 * account's own date stands. An account opened again counts by its last open.
 */
export function budgetEndsOn(
  account: string,
  closeDates: CloseDates,
): string | undefined {
  let end: string | undefined;
  // Every account the read knows: the closed ones and the declared ones.
  const known = new Set([
    ...closeDates.keys(),
    ...(closeDates.openedOn?.keys() ?? []),
  ]);
  for (const declared of known) {
    if (declared !== account && !declared.startsWith(`${account}:`)) continue;
    const closedAt = closeDates.get(declared);
    if (closedAt === undefined) return undefined;
    if (end === undefined || closedAt > end) end = closedAt;
  }
  return end;
}

/**
 * Whether a budget on `account` ended before `day`. It has nothing left to
 * track: a former job's income target went red every month after the account
 * closed and outranked real overspends on Home (w21/398).
 */
export function closedBefore(
  account: string,
  day: string,
  closeDates: CloseDates,
): boolean {
  const end = budgetEndsOn(account, closeDates);
  return end !== undefined && end < day;
}

/**
 * Whether `account` takes an entry dated `entryDate` (YYYY-MM-DD): opened on
 * or before it and not closed before it. An account opened later was offered
 * for a back-dated entry, and Done was refused with "not opened until".
 */
export function isOpenOn(
  account: string,
  entryDate: string,
  closeDates: CloseDates,
): boolean {
  const { openedAt, closedAt } = datesOn(account, entryDate, closeDates);
  if (openedAt !== undefined && entryDate < openedAt) return false;
  return closedAt === undefined || entryDate <= closedAt;
}

/**
 * Whether the ledger declares `account` (an `open` directive). Not claimed
 * when the read carried no declared accounts at all, so a failed or old read
 * never turns every account unknown.
 */
function isDeclared(account: string, closeDates: CloseDates): boolean {
  const opened = closeDates.openedOn;
  if (!opened || (opened.size === 0 && closeDates.size === 0)) return true;
  return opened.has(account) || closeDates.has(account);
}

/**
 * Whether a suggested account can be seeded into a posting: declared by the
 * ledger and open on the date. A receipt parse used to prefill an account the
 * ledger never opened, and the save then wrote it (w21/281).
 */
export function isSeedableOn(
  account: string,
  entryDate: string,
  closeDates: CloseDates,
): boolean {
  return (
    isDeclared(account, closeDates) && isOpenOn(account, entryDate, closeDates)
  );
}

/** The accounts a posting dated `entryDate` can use, in their order. */
export function openOn(
  accounts: readonly string[],
  entryDate: string,
  closeDates: CloseDates,
): string[] {
  return accounts.filter((account) => isOpenOn(account, entryDate, closeDates));
}

/**
 * The accounts the Accounts tree lists even at zero: every opened account but
 * those closed on or before `today`. A closed, emptied account kept showing as
 * a live "$0.00" row (w21/099). One closed with a balance left still lists,
 * through the balance itself: that is a ledger problem worth seeing. An account
 * that opens after `today` is not listed yet either: it read as a live "$0.00"
 * row, and a ledger with no other liabilities brought back a whole empty section
 * (w21/614).
 */
export function listedAccountsAsOf(
  accounts: readonly string[],
  today: string,
  closeDates: CloseDates,
): string[] {
  return accounts.filter((account) => {
    const { openedAt } = datesOn(account, today, closeDates);
    if (openedAt !== undefined && openedAt > today) return false;
    return closedOnBy(account, today, closeDates) === undefined;
  });
}

/**
 * The day `account` closed, when that is on or before `today`, as the
 * dashboard's Accounts page counts it closed. Undefined for an open account,
 * one opened again since, one whose close is dated later (it is not closed
 * yet), and a parent with no `close` of its own. A closed account that still
 * holds money stays listed (`listedAccountsAsOf`), and this is what marks it so
 * (w23-routine/345).
 */
export function closedOnBy(
  account: string,
  today: string,
  closeDates: CloseDates,
): string | undefined {
  const { closedAt } = datesOn(account, today, closeDates);
  return closedAt !== undefined && closedAt <= today ? closedAt : undefined;
}

/**
 * The closed account a search names exactly (ignoring case), with its close
 * date, when it is closed by `onDate`. A posting picker hides closed accounts,
 * so their exact name read as new and offered Create, which Open Account then
 * refused as "already open" (w21/122).
 */
/**
 * An account name as the picker compares it: NFC, case-folded as search folds
 * it (`foldCase`), one Arabic-script spelling (w21/836), and full-width Latin
 * and half-width katakana as their ordinary forms, as search folds them
 * (`foldWidth`, w21/912) — a name typed on a Japanese full-width input mode is
 * the account search found, not a new one. Accents stay: `Expenses:Cafe` and
 * `Expenses:Café` are two accounts, and this key decides whether one is the
 * other (w21/972). Search folds them separately (`fuzzyMatch`,
 * `showCreateBelowResults`).
 */
export function nameKey(text: string): string {
  return foldCase(foldArabicScript(foldWidth(text).normalize("NFC")));
}

export function closedAccountNamed(
  query: string,
  onDate: string,
  closeDates: CloseDates,
): { account: string; closedAt: string } | null {
  // As NFC, like the picker's search: a decomposed "Cafe" + U+0301 is the
  // account the user typed as "Café" (w21/256).
  const wanted = nameKey(query.trim());
  if (!wanted) return null;
  // One open now may have been closed on that day, between two of its opens.
  const everClosed = new Set([
    ...closeDates.keys(),
    ...(closeDates.earlier?.keys() ?? []),
  ]);
  for (const account of everClosed) {
    if (nameKey(account) !== wanted) continue;
    // An account the ledger opens after onDate is not "closed by" it — it
    // does not exist yet. `notYetOpenAccountNamed` owns that case (w21/374),
    // and the picker consults it when this yields.
    const { openedAt, closedAt } = datesOn(account, onDate, closeDates);
    if (openedAt !== undefined && onDate < openedAt) continue;
    if (closedAt !== undefined && onDate > closedAt) {
      return { account, closedAt };
    }
  }
  return null;
}

/**
 * The account a search names exactly (ignoring case) that the ledger opens only
 * after `onDate`, with its open date. A posting picker hides it for a back-dated
 * entry, so its exact name read as new and offered Create, which Open Account
 * then refused as "already open" (w21/374).
 */
export function notYetOpenAccountNamed(
  query: string,
  onDate: string,
  closeDates: CloseDates,
): { account: string; openedAt: string } | null {
  const wanted = nameKey(query.trim());
  if (!wanted) return null;
  for (const account of closeDates.openedOn?.keys() ?? []) {
    if (nameKey(account) !== wanted) continue;
    const { openedAt } = datesOn(account, onDate, closeDates);
    if (openedAt !== undefined && onDate < openedAt) {
      return { account, openedAt };
    }
  }
  return null;
}

/**
 * The first day any of `accounts` opens, when none of them takes an entry
 * dated `onDate` because they all open later. A back-dated entry's picker came
 * up blank as "No matching accounts" before anything was typed, with nothing
 * to say why (w21/643). Null when one is open, or the open dates are unknown.
 */
export function firstOpeningAfter(
  accounts: readonly string[],
  onDate: string,
  closeDates: CloseDates,
): string | null {
  let first: string | null = null;
  for (const account of accounts) {
    if (isOpenOn(account, onDate, closeDates)) return null;
    for (const { openedAt } of spansOf(account, closeDates)) {
      if (openedAt !== undefined && onDate < openedAt) {
        if (first === null || openedAt < first) first = openedAt;
      }
    }
  }
  return first;
}

/**
 * The day a budget on `account` ended, when one dated `onDate` falls after it:
 * that budget never applies (w21/877). Undefined for an account that is open,
 * unknown, or not yet closed on that date. A parent closed when it was split
 * into children that are still open has not ended (`budgetEndsOn`, w21/486), so
 * its Update and Add are not refused (w21/945).
 */
export function closedBeforeDate(
  account: string,
  onDate: string,
  closeDates: CloseDates,
): string | undefined {
  const endsOn = budgetEndsOn(account.trim(), closeDates);
  return endsOn !== undefined && onDate > endsOn ? endsOn : undefined;
}
