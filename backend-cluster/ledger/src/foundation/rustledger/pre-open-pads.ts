import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { everyOpenLocation } from "./block-index";
import { selfAndAncestors } from "./pad-recheck";
import { SOURCE_DATE } from "./source-date";
import { loadedFiles } from "./source-slice";

const DATE_PREFIX = new RegExp(`^${SOURCE_DATE}`, "u");

/** The accounts a directive moves or checks the balance of. */
function balanceAccounts(directive: DirectiveJson): string[] {
  switch (directive.type) {
    case "transaction":
      return directive.postings.map((posting) => posting.account);
    case "pad":
      return [directive.account, directive.source_account];
    case "balance":
      return [directive.account];
    default:
      return [];
  }
}

/**
 * The accounts the engine's pads and balance checks read short, and the
 * stream's first day. rustledger 0.24.0 sizes a pad from the postings dated
 * on or after the padded account's (or a child's) last `open`, and from none
 * of an account never opened; its balance checks skip a never-opened account,
 * leave one out of its parent's subtree, and skip a pad whose source is one.
 * Beancount's pad plugin and balance check read every posting, open or not,
 * and only `validate_active_accounts` reports the inactive reference
 * (w31-routine/343). So an account a posting, pad or balance names before its last
 * `open` in `directives`, or that no `open` opens, counts, when a pad or
 * balance reads it: as its own account, a parent's, or a pad's source.
 * `undefined` when none does.
 */
function accountsOpenedLate(
  directives: readonly DirectiveJson[],
): { since: string; late: Set<string> } | undefined {
  let since: string | undefined;
  const opened = new Map<string, string>();
  for (const directive of directives) {
    if (since === undefined || directive.date < since) since = directive.date;
    if (
      directive.type === "open" &&
      (opened.get(directive.account) ?? "") < directive.date
    ) {
      opened.set(directive.account, directive.date);
    }
  }
  const late = new Set<string>();
  const read = new Set<string>();
  for (const directive of directives) {
    if (directive.type === "pad" || directive.type === "balance") {
      balanceAccounts(directive).forEach((account) => read.add(account));
    }
    for (const account of balanceAccounts(directive)) {
      const open = opened.get(account);
      if (open === undefined || directive.date < open) late.add(account);
    }
  }
  const counted = [...late].filter((account) =>
    selfAndAncestors(account).some((name) => read.has(name)),
  );
  if (since === undefined || counted.length === 0) return undefined;
  return { since, late: new Set(counted) };
}

/**
 * `files` as the engine must read them to pad and check balances as
 * Beancount does: each `open` of an account {@link accountsOpenedLate} finds
 * dated the stream's first day, and an `open` that day appended to
 * `entryPoint` for each account none opens, every line number kept.
 * `directives` is the engine's stream of `files`. Read only for the padding
 * and the balance verdicts; the engine's errors for the inactive accounts
 * stay those of `files`. `undefined` when no pad or balance reads an account
 * so.
 */
export function withAccountsOpenFromStart(
  files: FileMap,
  entryPoint: string,
  directives: readonly DirectiveJson[],
): FileMap | undefined {
  const found = accountsOpenedLate(directives);
  if (found === undefined) return undefined;
  const loaded = new Set(loadedFiles(files, entryPoint));
  const opens = everyOpenLocation(files, entryPoint);
  const lines = new Map<string, string[]>();
  const unopened: string[] = [];
  for (const account of found.late) {
    const written = (opens.get(account) ?? []).filter(({ file }) =>
      loaded.has(file),
    );
    if (written.length === 0) {
      unopened.push(account);
      continue;
    }
    for (const { file, line } of written) {
      const text = lines.get(file) ?? files[file]!.split("\n");
      text[line - 1] = text[line - 1]!.replace(DATE_PREFIX, found.since);
      lines.set(file, text);
    }
  }
  const opened: FileMap = { ...files };
  for (const [file, text] of lines) opened[file] = text.join("\n");
  if (unopened.length > 0) {
    opened[entryPoint] = [
      opened[entryPoint] ?? "",
      ...unopened.map((account) => `${found.since} open ${account}`),
      "",
    ].join("\n");
  }
  return opened;
}

/**
 * {@link withAccountsOpenFromStart} for a stream the engine reads rendered,
 * as a plugin transformed it: each late `open` dated the stream's first day,
 * and one that day for each account none opens.
 */
export function streamWithAccountsOpenFromStart(
  directives: readonly DirectiveJson[],
): DirectiveJson[] | undefined {
  const found = accountsOpenedLate(directives);
  if (found === undefined) return undefined;
  const unopened = new Set(found.late);
  const stream = directives.map((directive) => {
    if (directive.type !== "open" || !found.late.has(directive.account)) {
      return directive;
    }
    unopened.delete(directive.account);
    return { ...directive, date: found.since };
  });
  return [
    ...[...unopened].map((account): DirectiveJson => ({
      type: "open",
      date: found.since,
      account,
      currencies: [],
    })),
    ...stream,
  ];
}
