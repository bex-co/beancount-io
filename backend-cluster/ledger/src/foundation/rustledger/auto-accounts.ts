import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  closeLocations,
  datedCloseLocations,
  entryLocator,
  indexBlocks,
  openLocations,
  type BlockIndex,
} from "./block-index";
import {
  alreadyClosed,
  closeTreeKeeps,
  closeTreeSeesAutoOpens,
  POSTING,
  postingsAfterCloses,
} from "./generated-closes";
import { errorKey } from "./pad-recheck";
import { beancountPluginRuns } from "./plugins/collect-plugins";
import { isUnbookedDirective } from "./plugins/provenance";
import { withStockLines } from "./stock-lines";

type Open = Extract<DirectiveJson, { type: "open" }>;

/**
 * The engine's two ways of saying an account was never opened, and
 * discovery's for an `option "documents"` file of an account never opened or
 * opened after it (w31-routine/342): auto_accounts opens it on its first use, that
 * file included.
 */
const UNOPENED = [
  /^Account (\S+) was never opened$/u,
  withStockLines(/^Invalid reference to unknown account '(.+)'$/u),
  withStockLines(
    /^Invalid reference to (?:unknown|inactive) account '([^']+)' \(document ".*"\)$/u,
  ),
];

/**
 * The accounts a directive names, as Beancount's `get_entry_accounts` (a
 * custom directive's account values are not among them).
 */
export function directiveAccounts(directive: DirectiveJson): string[] {
  switch (directive.type) {
    case "transaction":
      return directive.postings.map((posting) => posting.account);
    case "pad":
      return [directive.account, directive.source_account];
    case "open":
    case "balance":
    case "note":
    case "document":
    case "close":
      return [directive.account];
    default:
      return [];
  }
}

/**
 * What Beancount's auto_accounts reads in the stream: `names` gives the
 * accounts each directive names to it. Stock books before any plugin runs,
 * so it reads no posting of a transaction refused before booking or whose
 * booking failed (`stockKeptEntries`, w31-routine/325). It never sees the closes
 * close_tree adds, nor, declared after it, a written close close_tree drops
 * (w31-routine/310), nor an open the engine made, nor one of `noUse`.
 */
function autoAccountsReader(
  files: FileMap,
  entryPoint: string,
  index: BlockIndex,
  written: ReadonlyMap<string, unknown>,
  noUse: ReadonlySet<DirectiveJson> = new Set(),
) {
  const writtenCloses = closeLocations(files, entryPoint, index);
  const keeps = closeTreeKeeps(files, entryPoint, index);
  const seen = (account: string) =>
    writtenCloses.has(account) && keeps(account);
  const names = (directive: DirectiveJson): string[] => {
    if (noUse.has(directive)) return [];
    switch (directive.type) {
      case "transaction":
        return isUnbookedDirective(directive)
          ? []
          : directiveAccounts(directive);
      case "close":
        return seen(directive.account) ? [directive.account] : [];
      case "open":
        return written.has(directive.account) ? [directive.account] : [];
      default:
        return directiveAccounts(directive);
    }
  };
  return { names, seen, writtenCloses };
}

/** Each account and its open's date, by date, then account. */
const byDate = ([a, on]: [string, string], [b, other]: [string, string]) =>
  on === other ? (a < b ? -1 : 1) : on < other ? -1 : 1;

/**
 * The engine's auto_accounts opens each account a transaction names on its
 * date, as written, whatever postings the engine then keeps of it. Stock's
 * reads the booked entries: no posting of a transaction it refuses before
 * booking or whose booking fails (w31-routine/325), and no blank posting it drops
 * because the transaction already balances without it (w31-routine/356). An account
 * only such postings named was listed beside the ledger's, read as unused by
 * `nounused`, as a child by `leafonly`, and closed before its first posting.
 * Each account the source does not open that the engine opened on a day
 * whose text has a posting to it, and that nothing stock's plugin reads
 * names by then, is opened on the first directive that does, leading its
 * day, or not at all, and the closes close_tree made of one no longer opened
 * go with it. Read before the checking plugins, which read these opens.
 */
export function withoutUnreadAutoOpens(
  directives: DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): DirectiveJson[] {
  if (beancountPluginRuns(files[entryPoint], "auto_accounts").length === 0) {
    return directives;
  }
  const index = indexBlocks(files);
  const written = openLocations(files, entryPoint, index);
  const engineOpened = new Map<string, string>();
  for (const directive of directives) {
    if (
      directive.type === "open" &&
      !written.has(directive.account) &&
      !engineOpened.has(directive.account)
    ) {
      engineOpened.set(directive.account, directive.date);
    }
  }
  if (engineOpened.size === 0) return directives;
  const { names, writtenCloses } = autoAccountsReader(
    files,
    entryPoint,
    index,
    written,
  );
  const firstUse = new Map<string, string>();
  for (const directive of directives) {
    for (const account of names(directive)) {
      if (engineOpened.has(account) && !firstUse.has(account)) {
        firstUse.set(account, directive.date);
      }
    }
  }
  // The engine's open stands where stock's plugin reads a use by then, or
  // no posting of its day names the account: another plugin made it.
  const locate = entryLocator(files, entryPoint, index);
  const moved = new Map<string, string>();
  const dropped = new Set<string>();
  for (const [account, opened] of engineOpened) {
    const first = firstUse.get(account);
    if (
      (first !== undefined && first <= opened) ||
      locate(opened, (line) => POSTING.exec(line)?.[1] === account, false) ===
        null
    ) {
      continue;
    }
    if (first === undefined) dropped.add(account);
    else moved.set(account, first);
  }
  if (moved.size === 0 && dropped.size === 0) return directives;
  const opens = [...moved].sort(byDate).map(([account, date]): Open => ({
    type: "open",
    date,
    account,
    currencies: [],
  }));
  // Among the day's other opens auto_accounts made, by account.
  const leads = (open: Open, directive: DirectiveJson) =>
    open.date < directive.date ||
    (open.date === directive.date &&
      !(
        directive.type === "open" &&
        engineOpened.has(directive.account) &&
        directive.account < open.account
      ));
  const stream: DirectiveJson[] = [];
  let next = 0;
  for (const directive of directives) {
    while (next < opens.length && leads(opens[next]!, directive)) {
      stream.push(opens[next++]!);
    }
    const account =
      directive.type === "open" || directive.type === "close"
        ? directive.account
        : undefined;
    if (
      account !== undefined &&
      (directive.type === "open"
        ? moved.has(account) || dropped.has(account)
        : dropped.has(account) && !writtenCloses.has(account))
    ) {
      continue;
    }
    stream.push(directive);
  }
  return [...stream, ...opens.slice(next)];
}

/**
 * The stream with a close of each of `accounts` the source does not close,
 * as Beancount's close_tree adds it: on the date of the first close the
 * source writes of a parent, after that close and the closes the engine's
 * close_tree made with it. One dated before the account's open is the
 * "being closed" error `inactiveAfterGeneratedCloses` reports.
 */
function withTreeCloses(
  directives: readonly DirectiveJson[],
  accounts: readonly string[],
  writtenCloses: ReadonlyMap<string, unknown>,
): DirectiveJson[] {
  const unclosed = new Set(
    accounts.filter((account) => !writtenCloses.has(account)),
  );
  if (unclosed.size === 0) return [...directives];
  const stream: DirectiveJson[] = [];
  let pending: DirectiveJson[] = [];
  for (const directive of directives) {
    const written =
      directive.type === "close" && writtenCloses.has(directive.account);
    if (
      pending.length > 0 &&
      (directive.type !== "close" ||
        written ||
        directive.date !== pending[0]!.date)
    ) {
      stream.push(...pending);
      pending = [];
    }
    stream.push(directive);
    if (directive.type !== "close" || !written) continue;
    const parent = `${directive.account}:`;
    for (const account of [...unclosed].sort()) {
      if (!account.startsWith(parent)) continue;
      unclosed.delete(account);
      pending.push({ type: "close", date: directive.date, account });
    }
  }
  return [...stream, ...pending];
}

/**
 * Beancount's `auto_accounts` opens every account no `open` names, on the
 * date of the first directive that names it, of any kind. The engine's opens
 * none named only by a note or a close (a parent `close_tree` closes, say),
 * so it reported each as never opened, where bean-check passes (w21/737).
 * It opens the rest on their first posting, balance or pad, so a note,
 * document or close dated earlier read as used before the open (w31-routine/309).
 * With the plugin declared, each account the source does not open is opened
 * on its first use, as Beancount does, in place of the engine's later open,
 * and the engine's errors about it are dropped. A close the engine read
 * before its own open closed nothing to it: each posting after it gets the
 * error a close raises. `auto` runs it too (w31-routine/155). `noUse` holds the
 * entries stock's plugin never sees: the zero balances the engine drained
 * after a close close_tree drops (w31-routine/311). Nor does it read a transaction
 * stock refuses (w31-routine/325). Each close after an account's first is "already
 * closed", as the engine reports one for an account it opened itself
 * (w31-routine/366).
 */
export function openAutoAccounts(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
  noUse: ReadonlySet<DirectiveJson> = new Set(),
): { directives: DirectiveJson[]; errors: BeancountError[] } {
  const unopened = (error: BeancountError) =>
    error.code === "E1001"
      ? UNOPENED.map((pattern) => pattern.exec(error.message)?.[1]).find(
          (account) => account !== undefined,
        )
      : undefined;
  if (
    beancountPluginRuns(files[entryPoint], "auto_accounts").length === 0 ||
    !errors.some((error) => unopened(error) !== undefined)
  ) {
    return { directives: [...directives], errors: [...errors] };
  }
  const index = indexBlocks(files);
  const written = openLocations(files, entryPoint, index);
  // The opens the source writes, and the engine's own of the rest.
  const opened = new Set<string>();
  const engineOpened = new Map<string, string>();
  for (const directive of directives) {
    if (directive.type !== "open") continue;
    if (written.has(directive.account)) opened.add(directive.account);
    else if (!engineOpened.has(directive.account)) {
      engineOpened.set(directive.account, directive.date);
    }
  }
  const missing = new Set(
    errors
      .map(unopened)
      .filter(
        (account): account is string =>
          account !== undefined && !opened.has(account),
      ),
  );
  const { names, seen, writtenCloses } = autoAccountsReader(
    files,
    entryPoint,
    index,
    written,
    noUse,
  );
  const firstUse = new Map<string, string>();
  for (const directive of directives) {
    for (const account of names(directive)) {
      if (missing.has(account) && !firstUse.has(account)) {
        firstUse.set(account, directive.date);
      }
    }
  }
  // Each open leads its day, by account, as Beancount sorts the opens it
  // makes; the engine's own, later, gives way to it.
  const opens = [...firstUse]
    .sort(byDate)
    .map(([account, date]): DirectiveJson => ({
      type: "open",
      date,
      account,
      currencies: [],
    }));
  let withOpens: DirectiveJson[] = [];
  let next = 0;
  for (const directive of directives) {
    while (next < opens.length && opens[next]!.date <= directive.date) {
      withOpens.push(opens[next++]!);
    }
    if (directive.type === "open" && firstUse.has(directive.account)) continue;
    withOpens.push(directive);
  }
  // Declared after auto_accounts, close_tree closes each account it opened
  // under a parent the source closes. The engine's closes only the accounts
  // its own run opened, none named only by a note or a document (w31-routine/311).
  if (closeTreeSeesAutoOpens(files, entryPoint)) {
    withOpens = withTreeCloses(
      withOpens,
      [...firstUse.keys()].filter((account) => !engineOpened.has(account)),
      writtenCloses,
    );
  }
  const closedEarly = new Map<string, string>();
  for (const directive of directives) {
    if (
      directive.type !== "close" ||
      !firstUse.has(directive.account) ||
      !seen(directive.account) ||
      closedEarly.has(directive.account)
    ) {
      continue;
    }
    const late = engineOpened.get(directive.account);
    if (late !== undefined && directive.date < late) {
      closedEarly.set(directive.account, directive.date);
    }
  }
  // The engine read each close before its own open as a close of an account
  // never opened, dropped above, and the first after it as the first close.
  // Stock reports every close after the first, by date, as a duplicate
  // (w31-routine/366): each gets the engine's words for one of its own accounts,
  // where the engine did not already report it.
  const raised = new Set(errors.map(errorKey));
  const closes = datedCloseLocations(files, entryPoint, index);
  const duplicates = [...firstUse.keys()]
    .filter(seen)
    .flatMap((account) =>
      (closes.get(account) ?? [])
        .slice(1)
        .map((at) => alreadyClosed(account, at)),
    )
    .filter((error) => !raised.has(errorKey(error)));
  return {
    directives: withOpens,
    errors: [
      ...errors.filter((error) => {
        const account = unopened(error);
        return account === undefined || !firstUse.has(account);
      }),
      ...duplicates,
      ...postingsAfterCloses(withOpens, closedEarly, files, entryPoint),
    ],
  };
}
