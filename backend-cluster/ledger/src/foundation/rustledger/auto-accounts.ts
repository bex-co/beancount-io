import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { closeLocations, indexBlocks, openLocations } from "./block-index";
import { closeTreeKeeps, postingsAfterCloses } from "./generated-closes";
import { beancountPluginRuns } from "./plugins/collect-plugins";

/** The engine's two ways of saying an account was never opened. */
const UNOPENED = [
  /^Account (\S+) was never opened$/u,
  /^Invalid reference to unknown account '(.+)'$/u,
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
 * Beancount's `auto_accounts` opens every account no `open` names, on the
 * date of the first directive that names it, of any kind. The engine's opens
 * none named only by a note or a close (a parent `close_tree` closes, say),
 * so it reported each as never opened, where bean-check passes (w21/737).
 * It opens the rest on their first posting, balance or pad, so a note,
 * document or close dated earlier read as used before the open (w31/309).
 * With the plugin declared, each account the source does not open is opened
 * on its first use, as Beancount does, in place of the engine's later open,
 * and the engine's errors about it are dropped. A close the engine read
 * before its own open closed nothing to it: each posting after it gets the
 * error a close raises. `auto` runs it too (w31/155).
 */
export function openAutoAccounts(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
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
  // Beancount's auto_accounts never sees the closes close_tree adds, nor,
  // declared after it, a written close close_tree drops (w31/310).
  const writtenCloses = closeLocations(files, entryPoint, index);
  const keeps = closeTreeKeeps(files, entryPoint, index);
  const seen = (account: string) =>
    writtenCloses.has(account) && keeps(account);
  const names = (directive: DirectiveJson) =>
    directive.type === "close" && !seen(directive.account)
      ? []
      : directiveAccounts(directive);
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
    .sort(([a, on], [b, other]) =>
      on === other ? (a < b ? -1 : 1) : on < other ? -1 : 1,
    )
    .map(([account, date]): DirectiveJson => ({
      type: "open",
      date,
      account,
      currencies: [],
    }));
  const withOpens: DirectiveJson[] = [];
  let next = 0;
  for (const directive of directives) {
    while (next < opens.length && opens[next]!.date <= directive.date) {
      withOpens.push(opens[next++]!);
    }
    if (directive.type === "open" && firstUse.has(directive.account)) continue;
    withOpens.push(directive);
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
  return {
    directives: withOpens,
    errors: [
      ...errors.filter((error) => {
        const account = unopened(error);
        return account === undefined || !firstUse.has(account);
      }),
      ...postingsAfterCloses(withOpens, closedEarly, files, entryPoint),
    ],
  };
}
