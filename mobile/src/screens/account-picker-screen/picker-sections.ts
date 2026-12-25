/**
 * View-model for the account picker: which sections the list shows for a given
 * query and chip, and where a given account sits in them. Screen-local because
 * these encode this screen's UX policy, not anything about ledger metadata.
 *
 * Kept free of any `@/` imports so the jest-lite runner can require it.
 */
import {
  firstOpeningAfter,
  nameKey,
  openOn,
  type CloseDates,
} from "../../common/account-close-dates";
import { takesBudget, type RootNames } from "../../common/account-root";
import { foldAccents } from "../../common/accent-fold";
import { filterAccounts } from "../../common/account-search";
import { foldDottedI } from "../../common/merchant-key";
import {
  topAccounts,
  type RankingContext,
} from "../../common/account-frecency";
import { type AccountSection } from "../../common/ledger-meta-utils";

/** The "All" chip — no root filter applied. */
export const ALL_ROOTS = null;

/**
 * How many accounts the pinned Recent block holds. Five is what fits above the
 * fold next to the chips without pushing the browse list off screen — past
 * that, scanning the block costs more than the scroll it saves.
 */
export const RECENT_LIMIT = 5;

/** Which of the three ways to reach an account a row represents. */
type SelectionSource = "recents" | "search" | "browse";

/**
 * A section of the picker list. `source` is stamped where the section is built,
 * because that is the only place that knows it for certain — deriving it at
 * render from a flag plus "is a query active" would admit combinations this
 * function never produces.
 */
export interface PickerSection extends AccountSection {
  source: SelectionSource;
}

/** What the sections are ranked and pinned from. */
export interface PickerSectionOptions {
  /** The ledger's usage and the instant to rank it against. */
  ranking?: RankingContext;
  /** Localized header for the pinned block; pinning needs this and `ranking`. */
  recentTitle?: string;
}

/**
 * Account names in hierarchy order, compared segment by segment (case and
 * accents folded as search folds them): a parent, then all its descendants,
 * before its next sibling. Declaration order scattered one institution's
 * accounts across the list (w21/1016). Segment-wise because comparing whole
 * strings would put `A-b` between `A` and `A:b`.
 */
function compareAccountNames(a: string, b: string): number {
  const left = a.split(":");
  const right = b.split(":");
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const x = foldAccents(left[i]!).toLowerCase();
    const y = foldAccents(right[i]!).toLowerCase();
    if (x !== y) return x < y ? -1 : 1;
  }
  return left.length - right.length;
}

/** Whether the query is narrowing the list, as opposed to plain browsing. */
export function isSearchQuery(query: string): boolean {
  return query.trim().length > 0;
}

/**
 * A query spans every root — the chip filter would only hide matches — so it
 * collapses to one section of ranked results; otherwise the chip narrows the
 * grouped browse list (`sections`, grouped once by the caller), under a pinned
 * Recent block whenever there is usage to pin.
 *
 * A lone section carries an empty title: with nothing to tell apart, a header
 * is just a band of chrome. Callers render a header only when `title` is set,
 * so the rule lives here rather than being re-derived from the array length —
 * and it is why the recents live here too: pinning a titled block above an
 * untitled one would leave the browse rows looking like part of it.
 */
export function visibleAccountSections(
  sections: AccountSection[],
  accounts: string[],
  query: string,
  activeRoot: string | null,
  { ranking, recentTitle }: PickerSectionOptions = {},
): PickerSection[] {
  if (isSearchQuery(query)) {
    // No pinned block here: a query already says what the user is after, and
    // recents would only push the answer further down the screen. Usage still
    // ranks, though — it breaks ties between equally-good matches.
    const matches = filterAccounts(query, accounts, ranking);
    // No sections at all, not one empty section: SectionList counts a section
    // as two virtual items (header + footer) even with no data, so
    // `ListEmptyComponent` — the no-results text and the create row — only
    // renders when this array is itself empty.
    return matches.length === 0
      ? []
      : [{ title: "", data: matches, source: "search" }];
  }
  const visible = (
    activeRoot === ALL_ROOTS
      ? sections
      : sections.filter(({ title }) => title === activeRoot)
  ).map((section) => ({
    ...section,
    data: [...section.data].sort(compareAccountNames),
    source: "browse" as const,
  }));

  if (ranking && recentTitle) {
    // `accounts` is what this picker can offer, so a pinned account is always
    // one the list could show — and, under a root chip, one under that root:
    // narrowing to Expenses must not offer Assets:Cash first (w21/021).
    const offered =
      activeRoot === ALL_ROOTS
        ? accounts
        : accounts.filter(
            (account) =>
              account === activeRoot || account.startsWith(`${activeRoot}:`),
          );
    const recents = topAccounts(ranking, RECENT_LIMIT, offered);
    if (recents.length > 0) {
      return [
        { title: recentTitle, data: recents, source: "recents" },
        ...visible,
      ];
    }
  }
  return visible.length > 1
    ? visible
    : visible.map((s) => ({ ...s, title: "" }));
}

/** What the picker knows about the caller's write access to this ledger. */
export interface LedgerWriteAccess {
  /** True only once the ledger's permissions resolved and allow writing. */
  canWrite: boolean;
  /** The permission query is still in flight. */
  loading?: boolean;
  /** The permission query failed. */
  error?: unknown;
}

/**
 * A filter picker only reads: its Create row opened Open Account, whose Done
 * would write an `open` from a filter (w21/528).
 */
function offersCreate(type?: string): boolean {
  return type !== "filter";
}

/**
 * Whether the create-account row belongs in the empty state. It renders exactly
 * when a query matched nothing (no sections at all — see
 * `visibleAccountSections`), or the picker has no accounts to offer
 * (`blankPickerNote`, w21/643), *and* the caller may write to this ledger:
 * offering Create to a read-only collaborator only walks them into the open
 * account screen's write guard.
 *
 * Anything unresolved counts as read-only, so the row never flashes enabled
 * before permissions land: `canWrite` is false until the ledger's own
 * permissions have been read back (and on error), and this re-checks both.
 */
export function showCreateAccountRow(
  query: string,
  visibleSectionCount: number,
  access: LedgerWriteAccess,
  type?: string,
  hasAccounts = true,
): boolean {
  if (!offersCreate(type) || !access.canWrite || access.error) {
    return false;
  }
  return (isSearchQuery(query) || !hasAccounts) && visibleSectionCount === 0;
}

/**
 * Whether the create-account row also belongs under search results. The
 * scattered-letter matcher finds something for almost any word ("pets" in
 * `Expenses:Transport:Tram`), which left a genuinely new name with no way to
 * create it (w21/258). The row follows the results whenever no result contains
 * every word of the query as a contiguous piece of its name — a name the
 * ledger already has is a real hit and needs no Create. A piece within a
 * segment is not one: "car" is inside `CreditCard`, `Healthcare` and `Carpet`,
 * none of them a category called car, and the row was hidden (w21/928). So a
 * query without a path is a hit only as a whole segment, or a hyphenated part of
 * one (spaces ignored:
 * "credit card" is `CreditCard`), or as words that are each a whole segment of
 * one account. Same access rules as the empty state's row.
 */
export function showCreateBelowResults(
  query: string,
  results: readonly string[],
  access: LedgerWriteAccess,
  type?: string,
): boolean {
  if (
    !offersCreate(type) ||
    !access.canWrite ||
    access.error ||
    results.length === 0
  ) {
    return false;
  }
  // Words and partial paths follow the search fold for Turkish i (w31-routine/279).
  // Whole paths below still use nameKey so Yapi and Yapı can coexist.
  const searchKey = (text: string) => foldDottedI(nameKey(text));
  const words = searchKey(query.trim()).split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  // A query that starts at a root account ("Expenses:Food") is a whole name,
  // not a piece of one: it is a hit only when the ledger has exactly that
  // account, so a new "Expenses:Food" beside "Expenses:Food:Groceries" can
  // still be created (w21/452). A partial path ("food:groc") stays a piece.
  const wholeName = nameKey(query)
    .split(":")
    .map((part) => part.trim())
    .join(":");
  const rootOf = (name: string) => name.split(":")[0];
  if (
    wholeName.includes(":") &&
    results.some((account) => rootOf(nameKey(account)) === rootOf(wholeName))
  ) {
    return !results.some((account) => nameKey(account) === wholeName);
  }
  if (wholeName.includes(":")) {
    return !results.some((account) => {
      const name = searchKey(account);
      return words.every((word) => name.includes(word));
    });
  }
  // A single word is a search, not a name: "cafe" is a hit on `Expenses:Café`,
  // while a path typed whole is compared exactly above (w21/929, w21/972).
  const looseWords = words.map(foldAccents);
  const joined = looseWords.join("");
  return !results.some((account) => {
    // A hyphenated or underscored segment also offers its parts as names.
    const segments = foldAccents(searchKey(account))
      .split(":")
      .flatMap((segment) => [segment, ...segment.split(/[-_]/)]);
    return (
      segments.includes(joined) ||
      looseWords.every((word) => segments.includes(word))
    );
  });
}

/** Where an account sits in rendered sections, for scrolling it into view. */
export function findAccountLocation(
  sections: AccountSection[],
  account: string | undefined,
): { sectionIndex: number; itemIndex: number } | null {
  if (!account) {
    return null;
  }
  for (const [sectionIndex, section] of sections.entries()) {
    const itemIndex = section.data.indexOf(account);
    if (itemIndex !== -1) {
      return { sectionIndex, itemIndex };
    }
  }
  return null;
}

/**
 * The accounts plus every parent between their root and themselves, each
 * parent just before its first child: `Expenses:Food` ahead of
 * `Expenses:Food:Groceries`. The ledger lists only opened accounts, so a
 * category could not be chosen to filter by, though the server filters by a
 * parent and the Accounts tab opens one as a combined journal (w21/036).
 * Only a filter may offer these — a posting can't target an unopened parent.
 */
export function withParentAccounts(accounts: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const account of accounts) {
    const parts = account.split(":");
    for (let depth = 2; depth < parts.length; depth++) {
      const parent = parts.slice(0, depth).join(":");
      if (!seen.has(parent)) {
        seen.add(parent);
        result.push(parent);
      }
    }
    if (!seen.has(account)) {
      seen.add(account);
      result.push(account);
    }
  }
  return result;
}

/**
 * The accounts a picker lists. A filter keeps every opened account plus their
 * parents (w21/036). A budget is offered the accounts open today plus their
 * parents too: "Food: 600 a month" across its children is the commonest budget,
 * the server rolls children up by prefix, and a budget's account need not be
 * opened itself, so `Expenses:Food` was reachable only through a spurious
 * `open` (w21/396), and so are the roots (w21/876). A posting gets only
 * accounts open on its date. A budget is offered only the accounts it may be on
 * (`takesBudget`, w21/304).
 */
export function pickerAccounts(
  type: string,
  opened: readonly string[],
  onDate: string,
  closeDates: CloseDates,
  rootNames: RootNames = {},
): string[] {
  if (type === "filter") return withParentAccounts(opened);
  const allOpen = openOn(opened, onDate, closeDates);
  if (type !== "budget") return allOpen;
  const open = allOpen.filter((account) => takesBudget(account, rootNames));
  // And the roots themselves, each ahead of its accounts: "Total monthly
  // spending" budgets Expenses whole, and the server rolls its children up by
  // prefix (w21/876).
  const roots = [...new Set(open.map((account) => account.split(":")[0]!))];
  return [
    ...roots.filter((root) => !open.includes(root)),
    ...withParentAccounts(open),
  ];
}

/** What a picker with nothing to browse says before anything is typed. */
interface BlankPickerNote {
  /** Its translation key, filled with `date` when the sentence names a day. */
  key: string;
  date?: string;
  /** Whether the way on is to open an account, rather than change the date. */
  opensAccount: boolean;
}

/**
 * Why a picker offers nothing (`pickerAccounts` is empty), or null when that
 * needs no more than "No matching accounts". It asks about the accounts this
 * picker could offer, not the ledger's: one bank account was enough to leave a
 * budget's picker, which takes Income and Expenses only, blank with no reason
 * and no way on (w23-routine/520). Each reason holds on `onDate`, the day the
 * entry is dated: no such account yet, one that opens later (w21/643), or none
 * still open.
 */
export function blankPickerNote(
  type: string,
  opened: readonly string[],
  onDate: string,
  closeDates: CloseDates,
  rootNames: RootNames = {},
): BlankPickerNote | null {
  if (opened.length === 0) {
    return { key: "accountPickerNoAccounts", opensAccount: true };
  }
  if (type !== "budget") {
    const date = firstOpeningAfter(opened, onDate, closeDates);
    return date
      ? { key: "accountPickerOpenLater", date, opensAccount: false }
      : null;
  }
  const offered = opened.filter((account) => takesBudget(account, rootNames));
  if (offered.length === 0) {
    return { key: "accountPickerNoBudgetAccounts", opensAccount: true };
  }
  const date = firstOpeningAfter(offered, onDate, closeDates);
  return date
    ? { key: "accountPickerBudgetOpensLater", date, opensAccount: false }
    : {
        key: "accountPickerNoBudgetAccountOpen",
        date: onDate,
        opensAccount: true,
      };
}

/**
 * A name's words: its segments, their hyphenated parts, the humps of
 * `CreditCard`, and every Han character, which no space sets apart.
 */
const WORD_BREAK = /[\s:_-]+|(?<=\p{Ll})(?=\p{Lu})|(?=\p{Script=Han})/u;

/**
 * Whether each word of `query` starts at a word of `account`: "sav", "savings"
 * and "liab:visa" name an account, "rent" does not name `Assets:Current`. The
 * scattered letters that search also accepts would name one for any word.
 */
function namesAccount(query: string, account: string): boolean {
  const words = (text: string) =>
    text.normalize("NFC").split(WORD_BREAK).filter(Boolean);
  const key = (text: string) => foldAccents(foldDottedI(nameKey(text)));
  const parts = words(account).map(key);
  const typed = query.split(/[\s:_-]+/).filter(Boolean);
  return (
    typed.length > 0 &&
    typed.every((word) =>
      parts.some((_, at) => parts.slice(at).join("").startsWith(key(word))),
    )
  );
}

/**
 * What a search in a budget's picker asks for that no budget may be on
 * (`takesBudget`), or null (w23-routine/521):
 *
 * - `"name"`: the typed name is under another root ("liabilities:visa"), so it
 *   is not offered to create either;
 * - `"account"`: it names an account the picker leaves out and none it lists.
 *   `Assets:Savings` read as "No matching accounts". A budget's own "savings"
 *   may still be created, as `Expenses:Savings`.
 */
export function leftOutOfBudget(
  query: string,
  /** The full name Create would give the query (`createdAccountName`). */
  createdName: string,
  opened: readonly string[],
  results: readonly string[],
  rootNames: RootNames = {},
): "name" | "account" | null {
  if (!isSearchQuery(query)) return null;
  if (!takesBudget(createdName, rootNames)) return "name";
  if (results.some((account) => namesAccount(query, account))) return null;
  return opened.some(
    (account) =>
      !takesBudget(account, rootNames) && namesAccount(query, account),
  )
    ? "account"
    : null;
}
