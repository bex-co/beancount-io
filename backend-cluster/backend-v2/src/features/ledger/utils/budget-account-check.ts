import {
  DirectiveType,
  type FavaApiClient,
  type JournalClosePublic,
  type JournalOpenPublic,
  unwrapFavaResponse,
} from "@/foundation/fava";
import { ValidationError } from "@/shared/errors";
import type { ReportedProjection } from "@/features/ledger/utils/bean-check-errors";
import {
  normalizeIsoDate,
  SOURCE_DATE_PATTERN,
} from "@/features/ledger/utils/directive-date";
import {
  directiveHeaders,
  type ParsedDirective,
  unescapeString,
} from "@/features/ledger/utils/directive-text";
import { splitByteOrderMark } from "@/features/ledger/utils/byte-order-mark";
import { isSkippedLine } from "@/features/ledger/utils/skipped-line";

interface BudgetAccountRef {
  readonly index: number;
  readonly account: string;
  /** The budget's currency; a budget whose amount does not parse has none. */
  readonly currency?: string;
  /** The budget's `YYYY-MM-DD` date, which a `close` on or before it ends. */
  readonly date?: string;
}

/** A budget as its header reads: its account, date and currency. */
interface HeaderBudget {
  readonly account: string;
  readonly date: string;
  readonly currency?: string;
  /**
   * The account is written as a quoted string, which no account rename
   * rewrites (w31-routine/450).
   */
  readonly quoted?: true;
}

/**
 * An `open` a budget's currency is judged against: the account, its
 * `YYYY-MM-DD` date, the currencies it names (none: any currency), and where
 * it is, as `main.bean:3` or `entry 1 of this call`; a plugin's open has no
 * place (w1/444).
 */
export interface BudgetOpen {
  readonly account: string;
  readonly date: string;
  readonly currencies: readonly string[];
  /** The file it is written in, for an open the ledger already has. */
  readonly path?: string;
  readonly where?: string;
}

/**
 * A `close` a budget's date is judged against: the account, its
 * `YYYY-MM-DD` date, and where it is, as `main.bean:9` or `entry 1 of this
 * call` (w1/468).
 */
export interface BudgetClose {
  readonly account: string;
  readonly date: string;
  /** The file it is written in, for a close the ledger already has. */
  readonly path?: string;
  readonly where?: string;
}

interface BudgetAccountsFavaClient {
  reports: Pick<FavaApiClient["reports"], "getLedgerAccounts">;
  journal: Pick<FavaApiClient["journal"], "getJournal">;
}

/** Account tokens start with an uppercase, titlecase, or caseless letter (w31-routine/081). */
const ACCOUNT_START = /^[\p{Lu}\p{Lt}\p{Lo}]/u;
// A date as Beancount's lexer reads one: `2026/09/01`, `2026-9-1`, and
// extended zero-padded spellings like `02026-12-12` and `2026-012-012` too
// (w31-routine/109, w31-routine/576).
/** A column-0 tag (`#TODO`), which starts no entry. */
const TAG_LINE = /^#[A-Za-z0-9_/.-]/;
const OPEN_ACCOUNT = new RegExp(
  `^${SOURCE_DATE_PATTERN}[ \\t]*open[ \\t]+([^\\s";]+)`,
);
const CLOSE_ACCOUNT = new RegExp(
  `^${SOURCE_DATE_PATTERN}[ \\t]*close[ \\t]+([^\\s";]+)`,
);
/**
 * A budget's header through its account: `custom` (with or without a space
 * after the date, w31-routine/568) and its quoted type string (with or without
 * a space before it, its escapes read in `budgetFromHeader`, w31-routine/551),
 * then an account token or a string on the header's line. Stock reads a quoted
 * first value as a string, and Fava 1.31 keys the budget by its text all the
 * same (`tuple[str, str, Amount]`), so `custom "budget" "Expenses:Fod" …` is a
 * budget on `Expenses:Fod`, with or without spaces adjacent to quoted strings
 * (w31-routine/450, w31-routine/551).
 */
const BUDGET_ACCOUNT = new RegExp(
  `^${SOURCE_DATE_PATTERN}[ \\t]*custom[ \\t]*"((?:[^"\\\\]|\\\\.)*)"[ \\t]*(?:"((?:[^"\\\\]|\\\\.)*)"|([^\\s";]+))`,
);
/**
 * A budget's `"interval"` after its account (with or without spaces adjacent
 * to the quoted string, and allowing escaped characters inside it,
 * w31-routine/551), then its amount as Beancount's grammar reads one: a number
 * expression (`50`, `40 + 10`, `(300)`, `600 / 12`), then the token right
 * after it, its currency, with or without a space before it (`50.00EUR`)
 * (w31-routine/276). A `/` that starts a futures currency (`50 /ESZ26`,
 * `10/6USD`) is that currency's, as the lexer's longest match reads it, not a
 * division.
 */
const BUDGET_AMOUNT =
  /^[ \t]*"(?:[^"\\]|\\.)*"[ \t]*((?:[-+*()\d.,\t ]|\/(?![A-Z0-9'._-]*[A-Z]))*)([^\s";,]*)/;

/**
 * First non-blank, non-comment line of a directive's text that Beancount
 * reads, past a leading byte-order mark as the engine reads it (w31-routine/100).
 */
function headerLineOf(text: string): string | undefined {
  for (const line of splitByteOrderMark(text).text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith(";")) continue;
    // Beancount skips a line starting with `*`, `#`, `:`, `!`, `&`, `?` or
    // `%` whole (`isSkippedLine`), so a budget under one is still the header
    // to validate — otherwise an `updateSourceSlice` edit hid the budget from
    // this check while the ledger committed it (w31-routine/096 follow-up, w31-routine/099).
    // A tag line (`#TODO`) is no header either: stock's parser refuses the
    // tag and reads the directive below it (w31-routine/244, w31-routine/269).
    if (isSkippedLine(line) || TAG_LINE.test(line)) continue;
    return line;
  }
  return undefined;
}

/**
 * A budget header's account and date and, when its amount has a number and a
 * currency after it, that currency. A quoted account is the string's text,
 * whatever it spells: one spelled as no account matches none, as an unopened
 * one does (w31-routine/450).
 */
function budgetFromHeader(header: string): HeaderBudget | undefined {
  const match = BUDGET_ACCOUNT.exec(header);
  if (!match) return undefined;
  const [, year, month, day, customType, quoted, token] = match;
  if (unescapeString(customType) !== "budget") return undefined;
  if (quoted === undefined && !ACCOUNT_START.test(token)) return undefined;
  const date = normalizeIsoDate(year, month, day);
  if (date === undefined) return undefined;
  const account = quoted === undefined ? token : unescapeString(quoted);
  const [, number, currency] =
    BUDGET_AMOUNT.exec(header.slice(match[0].length)) ?? [];
  const budget: HeaderBudget =
    number && /\d/.test(number) && currency
      ? { account, date, currency }
      : { account, date };
  return quoted === undefined ? budget : { ...budget, quoted: true };
}

/** A `close` header's account and date. */
function closeFromHeader(
  header: string,
): { account: string; date: string } | undefined {
  const match = CLOSE_ACCOUNT.exec(header);
  const account = match?.[4];
  if (!match || !account || !ACCOUNT_START.test(account)) return undefined;
  const date = normalizeIsoDate(match[1], match[2], match[3]);
  if (date === undefined) return undefined;
  return { account, date };
}

/**
 * An `open` header's account and date, and the currencies it names after them,
 * past its booking string and comment; none means the account takes any
 * currency.
 */
function openFromHeader(
  header: string,
): { account: string; date: string; currencies: string[] } | undefined {
  const match = OPEN_ACCOUNT.exec(header);
  const account = match?.[4];
  if (!match || !account || !ACCOUNT_START.test(account)) return undefined;
  const date = normalizeIsoDate(match[1], match[2], match[3]);
  if (date === undefined) return undefined;
  const currencies = header
    .slice(match[0].length)
    .replace(/"[^"]*"/g, " ")
    .split(";")[0]
    .split(/[\s,]+/)
    .filter(Boolean);
  return { account, date, currencies };
}

/**
 * Extract the `custom "budget"` account, its date and its currency from
 * a single-directive text slice (e.g. `updateSourceSlice`'s `newContent`), or
 * `undefined` when its header is not a `custom "budget"` directive (w31-routine/096).
 */
export function extractSingleBudget(text: string): HeaderBudget | undefined {
  const header = headerLineOf(text);
  return header ? budgetFromHeader(header) : undefined;
}

/**
 * Collect `custom "budget"` accounts, dates and currencies (with their
 * 0-based directive index) and the `open` and `close` directives in the same
 * parsed text (w31-routine/094, w1/444, w1/468). Non-budget `custom` directives and
 * non-account tokens are ignored.
 */
export function extractDirectiveBudgetAccounts(
  directives: readonly ParsedDirective[],
): {
  budgets: BudgetAccountRef[];
  openedInCall: BudgetOpen[];
  closedInCall: BudgetClose[];
} {
  const budgets: BudgetAccountRef[] = [];
  const openedInCall: BudgetOpen[] = [];
  const closedInCall: BudgetClose[] = [];
  directives.forEach((directive, index) => {
    if (!["Budget", "Open", "Close"].includes(directive.kind)) return;
    const header = headerLineOf(directive.text);
    if (!header) return;
    if (directive.kind === "Close") {
      const close = closeFromHeader(header);
      if (close)
        closedInCall.push({
          ...close,
          where: `directive ${index} of this call`,
        });
      return;
    }
    if (directive.kind === "Open") {
      const open = openFromHeader(header);
      if (open)
        openedInCall.push({
          ...open,
          where: `directive ${index} of this call`,
        });
      return;
    }
    const budget = budgetFromHeader(header);
    if (budget) {
      budgets.push({ index, ...budget });
    }
  });
  return { budgets, openedInCall, closedInCall };
}

const under = (parent: string) => (candidate: string) =>
  candidate === parent || candidate.startsWith(`${parent}:`);

/** include_source's page ceiling on the ledger service's journal. */
const OPENS_PAGE = 200;

/**
 * The ledger's `type` directives at or under `account`, with their source.
 * The journal's account filter is a search, so its matches are narrowed to
 * the subtree here.
 */
async function journalUnder<T extends JournalOpenPublic | JournalClosePublic>(
  favaApiClient: Pick<BudgetAccountsFavaClient, "journal">,
  ledgerOwner: string,
  ledgerName: string,
  account: string,
  type: T["directive_type"],
  action: string,
): Promise<T[]> {
  const found: T[] = [];
  for (let offset = 0; ; offset += OPENS_PAGE) {
    const { items, total } = await unwrapFavaResponse(
      favaApiClient.journal.getJournal(ledgerOwner, ledgerName, {
        account,
        directive_types: [type],
        include_source: true,
        limit: OPENS_PAGE,
        offset,
      }),
      action,
    );
    for (const item of items) {
      if (item.directive_type !== type) continue;
      const entry = item as T;
      if (under(account)(entry.account)) found.push(entry);
    }
    if (items.length === 0 || offset + OPENS_PAGE >= total) return found;
  }
}

/** Where a journal entry is, as `main.bean:3`; a plugin's has no place. */
const placeOf = ({ source }: JournalOpenPublic | JournalClosePublic) =>
  source && {
    path: source.path,
    where: `${source.path}:${source.lineno}`,
  };

/**
 * The ledger's `open` directives at or under `account`, each with its date,
 * the currencies it names and its `file:line` (w1/444).
 */
export async function ledgerOpensUnder(
  favaApiClient: Pick<BudgetAccountsFavaClient, "journal">,
  ledgerOwner: string,
  ledgerName: string,
  account: string,
): Promise<BudgetOpen[]> {
  const opens = await journalUnder<JournalOpenPublic>(
    favaApiClient,
    ledgerOwner,
    ledgerName,
    account,
    DirectiveType.Open,
    "get the budget account's opens",
  );
  return opens.map((open) => ({
    account: open.account,
    date: open.date,
    currencies: open.currencies ?? [],
    ...placeOf(open),
  }));
}

/**
 * The ledger's `close` directives at or under `account`, each with its date
 * and `file:line` (w1/468).
 */
export async function ledgerClosesUnder(
  favaApiClient: Pick<BudgetAccountsFavaClient, "journal">,
  ledgerOwner: string,
  ledgerName: string,
  account: string,
): Promise<BudgetClose[]> {
  const closes = await journalUnder<JournalClosePublic>(
    favaApiClient,
    ledgerOwner,
    ledgerName,
    account,
    DirectiveType.Close,
    "get the budget account's closes",
  );
  return closes.map((close) => ({
    account: close.account,
    date: close.date,
    ...placeOf(close),
  }));
}

/**
 * The root a budget's account sits under (`Expenses`): its closes are read
 * there once, which covers the account's own subtree and the accounts beside
 * it that a refusal suggests (w1/468).
 */
export const rootOf = (account: string) => account.split(":")[0];

/** `read`, asked once per account however many budgets share it. */
export function oncePerAccount<T>(
  read: (account: string) => Promise<T[]>,
): (account: string) => Promise<T[]> {
  const reads = new Map<string, Promise<T[]>>();
  return (account) => {
    const known = reads.get(account);
    if (known) return known;
    const opens = read(account);
    reads.set(account, opens);
    return opens;
  };
}

/**
 * The opens that limit which currencies a budget on `account` can match; []
 * when none limits them (the CLI's `budget_currency_bounds`, w1/443). A budget
 * report reads the account's whole subtree in the currencies it posted, never
 * converted, and Beancount posts to an account only the currencies its open
 * names. So when every open at or under `account` names currencies, those are
 * all a budget there can ever be matched in; an open that names none takes
 * any currency.
 */
function budgetCurrencyBounds(
  account: string,
  opens: readonly BudgetOpen[],
): BudgetOpen[] {
  const within = opens.filter((open) => under(account)(open.account));
  return within.length > 0 && within.every((open) => open.currencies.length > 0)
    ? within
    : [];
}

/**
 * Why a `currency` budget on `account` matches no spending, and the remedy;
 * `undefined` when it can (w1/444, the rule `bea add custom` applies since
 * w1/443). Beancount refuses every posting in a currency an account's open
 * does not name, and the budget report never converts, so such a budget reads
 * 0 actual forever while the account's real spending reads unbudgeted. Names
 * each limiting open where it is.
 */
export function unmatchedBudgetCurrency(
  account: string,
  currency: string,
  opens: readonly BudgetOpen[],
): { reason: string; remedy: string } | undefined {
  const bounds = budgetCurrencyBounds(account, opens).sort((a, b) =>
    a.account < b.account ? -1 : a.account > b.account ? 1 : 0,
  );
  const allowed = [...new Set(bounds.flatMap((open) => open.currencies))];
  if (bounds.length === 0 || allowed.includes(currency)) return undefined;
  const instead =
    allowed.length === 1
      ? allowed[0]
      : `${allowed.slice(0, -1).join(", ")} or ${allowed[allowed.length - 1]}`;
  const at = (open: BudgetOpen) => (open.where ? ` at ${open.where}` : "");
  const matches = `so a ${currency} budget on ${account} would match no spending: budget reports never convert currencies.`;
  if (bounds.length === 1 && bounds[0].account === account) {
    const [open] = bounds;
    return {
      reason: `${account} is opened${at(open)} for ${open.currencies.join(", ")} only, ${matches}`,
      remedy: `Budget in ${instead}, or widen that open`,
    };
  }
  const named = bounds.map(
    (open) => `${open.account}${at(open)} for ${open.currencies.join(", ")}`,
  );
  const more = named.length > 3 ? `; and ${named.length - 3} more` : "";
  return {
    reason: `Every account opened at or under ${account} allows other currencies only (${named.slice(0, 3).join("; ")}${more}), ${matches}`,
    remedy: `Budget in ${instead}, or widen one of those opens`,
  };
}

/**
 * The accounts `closes` close on or before `day`, each with its first such
 * close: Beancount refuses every posting to one after it (w1/468). A close
 * that one of `opens` follows is not one of them: the account takes postings
 * again from that day, which a budget dated `day` counts (w23-routine/542).
 */
function closedBy(
  day: string,
  closes: readonly BudgetClose[],
  opens: readonly { account: string; date: string }[],
): Map<string, BudgetClose> {
  const lastOpen = new Map<string, string>();
  for (const { account, date } of opens)
    if (date > (lastOpen.get(account) ?? "")) lastOpen.set(account, date);
  const first = new Map<string, BudgetClose>();
  for (const close of closes)
    if (
      close.date <= day &&
      close.date >= (lastOpen.get(close.account) ?? "")
    ) {
      const known = first.get(close.account);
      if (!known || close.date < known.date) first.set(close.account, close);
    }
  return first;
}

/**
 * The opens a budget dated `day` can match spending on: those whose account
 * `closes` does not close on or before it, unless it is opened again after
 * (the CLI's `budget_live_opens`, w1/467). A budget with no date judges every
 * open.
 */
export function liveOpens<T extends { account: string; date: string }>(
  opens: readonly T[],
  day: string | undefined,
  closes: readonly BudgetClose[],
): T[] {
  if (day === undefined) return [...opens];
  const closed = closedBy(day, closes, opens);
  return opens.filter(({ account }) => !closed.has(account));
}

/**
 * Why a budget dated `day` on `account` matches no spending because every
 * account opened at or under it is closed by then, and the remedy;
 * `undefined` when one of them is still open on `day`, or none is opened at
 * all (that is {@link unopenedBudgetAccount}'s refusal). The rule `bea add
 * custom` applies since w1/467: Beancount refuses every posting to an account
 * after its `close`, so such a budget reads 0 actual against its whole amount
 * every period from its date on. Names each close where it is, and the
 * accounts beside it still open on `day` (w1/468).
 *
 * `readOpens` reads the opens under the account's root. Only a refusal asks
 * for them, since an account opened again takes it back (w23-routine/542).
 */
export async function closedBudgetAccount(
  account: string,
  day: string,
  opened: readonly string[],
  closes: readonly BudgetClose[],
  readOpens: () => Promise<readonly BudgetOpen[]>,
): Promise<{ reason: string; remedy: string } | undefined> {
  const refusal = (opens: readonly BudgetOpen[]) =>
    closedRefusal(account, day, opened, closedBy(day, closes, opens));
  return refusal([]) && refusal(await readOpens());
}

function closedRefusal(
  account: string,
  day: string,
  opened: readonly string[],
  closed: ReadonlyMap<string, BudgetClose>,
): { reason: string; remedy: string } | undefined {
  const live = opened.filter((name) => !closed.has(name));
  if (!opened.some(under(account)) || live.some(under(account)))
    return undefined;
  const ended = [...closed.values()]
    .filter((close) => under(account)(close.account))
    .sort((a, b) =>
      a.account < b.account ? -1 : a.account > b.account ? 1 : 0,
    );
  const at = (close: BudgetClose) => (close.where ? ` at ${close.where}` : "");
  const why =
    "so a budget report would match no spending to it: Beancount refuses every posting to a closed account.";
  let reason: string;
  if (ended.length === 1 && ended[0].account === account) {
    const [close] = ended;
    reason = `budget account ${account} is closed on ${close.date}${at(close)}, on or before the budget's date ${day}, ${why}`;
  } else {
    const named = ended.map(
      (close) => `${close.account} on ${close.date}${at(close)}`,
    );
    const more = named.length > 3 ? `; and ${named.length - 3} more` : "";
    reason = `Every account opened at or under ${account} is closed on or before the budget's date ${day} (${named.slice(0, 3).join("; ")}${more}), ${why}`;
  }
  const nearest = nearestUnder(account, live);
  const beside =
    nearest.length > 0 ? ` (nearest open: ${nearest.join(", ")})` : "";
  return {
    reason,
    remedy: `Budget an account still open on ${day}${beside}, or open a new one first`,
  };
}

/**
 * A budget is a `custom "budget"` directive, whose account bean-check never
 * reads: one for an account the ledger lacks was committed with "no new
 * bean-check errors", and no report ever matched it (w23-routine/071, w31-routine/094,
 * w31-routine/096). Its account must be opened, or be a parent of an opened one
 * (w21/396), in the ledger or by an `open` in the same call, and one of those
 * must still be open on the budget's date, counting a `close` in the same
 * call ({@link closedBudgetAccount}, w1/468). Its currency must be one an
 * account opened at or under it, and open then, may hold, on the ledger as
 * the call would leave it ({@link unmatchedBudgetCurrency}, w1/444).
 */
export async function checkBudgetAccountsExist(params: {
  favaApiClient: BudgetAccountsFavaClient;
  ledgerOwner: string;
  ledgerName: string;
  budgets: readonly BudgetAccountRef[];
  openedInCall: readonly BudgetOpen[];
  closedInCall?: readonly BudgetClose[];
  field: "entries" | "text" | "newContent";
  itemLabel: "entry" | "directive";
}): Promise<ValidationError[]> {
  const {
    favaApiClient,
    ledgerOwner,
    ledgerName,
    budgets,
    openedInCall,
    closedInCall = [],
    field,
    itemLabel,
  } = params;
  if (budgets.length === 0) return [];
  const opened = [
    ...Object.keys(
      await unwrapFavaResponse(
        favaApiClient.reports.getLedgerAccounts(ledgerOwner, ledgerName),
        "get ledger accounts",
      ),
    ),
    ...openedInCall.map(({ account }) => account),
  ];
  const openAction =
    field === "newContent"
      ? "open the account first"
      : "add its `open` to the same call";
  const hint = `Budget an account the ledger opens, or a parent of one; ${openAction}; or pass \`allowInvalid: true\` to record the budget anyway.`;
  const opensUnder = oncePerAccount((account) =>
    ledgerOpensUnder(favaApiClient, ledgerOwner, ledgerName, account),
  );
  const closesUnder = oncePerAccount((root) =>
    ledgerClosesUnder(favaApiClient, ledgerOwner, ledgerName, root),
  );
  const issues = await Promise.all(
    budgets.map(async ({ index, account, currency, date }) => {
      const details = { [itemLabel]: index, account };
      const reason = unopenedBudgetAccount(account, opened);
      if (reason !== undefined)
        return [
          new ValidationError(
            field,
            `${itemLabel} ${index}: ${reason}`,
            hint,
            details,
          ),
        ];
      const closes =
        date === undefined
          ? []
          : [...(await closesUnder(rootOf(account))), ...closedInCall];
      const ended =
        date === undefined
          ? undefined
          : await closedBudgetAccount(
              account,
              date,
              opened,
              closes,
              async () => [
                ...(await opensUnder(rootOf(account))),
                ...openedInCall,
              ],
            );
      if (ended !== undefined)
        return [
          new ValidationError(
            field,
            `${itemLabel} ${index}: ${ended.reason}`,
            `${ended.remedy}; or pass \`allowInvalid: true\` to record the budget anyway.`,
            { ...details, date },
          ),
        ];
      if (currency === undefined) return [];
      const refused = unmatchedBudgetCurrency(
        account,
        currency,
        liveOpens(
          [...(await opensUnder(account)), ...openedInCall],
          date,
          closes,
        ),
      );
      return refused === undefined
        ? []
        : [
            new ValidationError(
              field,
              `${itemLabel} ${index}: ${refused.reason}`,
              `${refused.remedy}; or pass \`allowInvalid: true\` to record the budget anyway.`,
              { ...details, currency },
            ),
          ];
    }),
  );
  return issues.flat();
}

/**
 * Why a budget on `account` matches nothing in `opened`, naming the opened
 * accounts beside it under its deepest existing parent; `undefined` when the
 * account is opened or is a parent of an opened one (w21/396).
 */
export function unopenedBudgetAccount(
  account: string,
  opened: readonly string[],
): string | undefined {
  if (opened.some(under(account))) return undefined;
  const nearest = nearestUnder(account, opened);
  const suggestion =
    nearest.length > 0 ? `; nearest: ${nearest.join(", ")}` : "";
  return `budget account ${account} is not opened in this ledger, nor is any account under it${suggestion}`;
}

/**
 * Up to three of `names` under `account`'s deepest parent that has any,
 * sorted; none when no parent does.
 */
function nearestUnder(account: string, names: readonly string[]): string[] {
  const segments = account.split(":");
  for (let depth = segments.length - 1; depth > 0; depth -= 1) {
    const nearest = names.filter(under(segments.slice(0, depth).join(":")));
    if (nearest.length > 0) return [...new Set(nearest)].sort().slice(0, 3);
  }
  return [];
}

/**
 * The `custom "budget"` directives a whole ledger file declares, each with
 * the 1-based line its directive starts on, its account, date and currency;
 * its `open` directives with their dates and the currencies each names; and
 * its `close` directives with their dates: what a file write adds or orphans
 * is read from these (w31-routine/168, w31-routine/169, w1/444, w1/468).
 */
export function fileBudgetAccounts(text: string): {
  budgets: ({ line: number } & HeaderBudget)[];
  opens: {
    line: number;
    account: string;
    date: string;
    currencies: string[];
  }[];
  closes: { line: number; account: string; date: string }[];
} {
  const budgets: ({ line: number } & HeaderBudget)[] = [];
  const opens: ReturnType<typeof fileBudgetAccounts>["opens"] = [];
  const closes: { line: number; account: string; date: string }[] = [];
  for (const { line, kind, header } of directiveHeaders(text)) {
    if (kind === "Open") {
      const open = openFromHeader(header);
      if (open) opens.push({ line, ...open });
    } else if (kind === "Close") {
      const close = closeFromHeader(header);
      if (close) closes.push({ line, ...close });
    } else if (kind === "Budget") {
      const budget = budgetFromHeader(header);
      if (budget) budgets.push({ line, ...budget });
    }
  }
  return { budgets, opens, closes };
}

/** A write's projection (preview or allowInvalid commit) with the budget findings added as new errors (w23-routine/221, w31-routine/094, w31-routine/587). */
export function withBudgetIssues(
  validation: ReportedProjection,
  issues: readonly ValidationError[],
): ReportedProjection {
  if (issues.length === 0) return validation;
  return {
    errorsBefore: validation.errorsBefore,
    errorsAfter: validation.errorsAfter + issues.length,
    newErrors: [
      ...validation.newErrors,
      ...issues.map((issue) => ({ message: issue.message })),
    ],
    valid: false,
  };
}
