import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  closeLocations,
  entryLocator,
  everyCloseLocation,
  indexBlocks,
  openLocations,
  type BlockIndex,
} from "./block-index";
import { collectLedgerPlugins } from "./plugins/collect-plugins";
import { isUnbookedDirective } from "./plugins/provenance";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { includeTraversalOrder } from "./source-slice";

/** A posting line's account, after its flag if it has one. */
export const POSTING = /^\s+(?:[*!&#?%]\s*|[PSTCURM]\s+)?(\S+)/u;

/** The plugins that open every account a directive names. */
const OPENS_EVERY_ACCOUNT = new Set([
  "beancount.plugins.auto_accounts",
  "beancount.plugins.auto",
]);

/**
 * Whether Beancount keeps a close of the account, written or close_tree's.
 * close_tree runs at its place among the plugins and sees the accounts opened
 * by then: the written opens, or every account once auto_accounts has run. It
 * closes only those children, and drops the close of a parent not among them,
 * so declared before auto_accounts it keeps no close of an account the source
 * does not open (w21/775). Every close stands without close_tree.
 */
export function closeTreeKeeps(
  files: FileMap,
  entryPoint: string,
  index?: BlockIndex,
): (account: string) => boolean {
  const plugins = collectLedgerPlugins(files[entryPoint]);
  if (
    !plugins.includes("beancount.plugins.close_tree") ||
    seesAutoOpens(plugins)
  ) {
    return () => true;
  }
  const opened = openLocations(files, entryPoint, index);
  return (account) => opened.has(account);
}

/** Whether close_tree runs after auto_accounts (or `auto`) among `plugins`. */
function seesAutoOpens(plugins: readonly string[]): boolean {
  const at = plugins.indexOf("beancount.plugins.close_tree");
  return (
    at !== -1 &&
    plugins.slice(0, at).some((name) => OPENS_EVERY_ACCOUNT.has(name))
  );
}

/**
 * Whether close_tree runs after auto_accounts (or `auto`), so it sees every
 * account that plugin opens and closes each one under a closed parent.
 */
export function closeTreeSeesAutoOpens(
  files: FileMap,
  entryPoint: string,
): boolean {
  return seesAutoOpens(collectLedgerPlugins(files[entryPoint]));
}

/**
 * Postings after a close the source does not write: one `close_tree` adds for
 * each open child of a closed account. The engine validates the closes it
 * parsed, before its plugins run, so money moved into a child closed this way
 * with no error, where bean-check reports "Invalid reference to inactive
 * account" (w21/737). Each such transaction gets the error an explicit close
 * raises (E1003, once per account it posts to), on its first line.
 *
 * A close sorts after the day's other entries, so a posting on the close date
 * is still allowed, as Beancount allows it. And `close_tree` closes every
 * child, even one opened after its parent's close. Beancount walks the
 * entries in date order, so that close comes before the open: the child
 * stays open, and the ledger has one error instead, "Unopened account … is
 * being closed", placed here on the parent's close. Read as closed, each
 * posting to such a child was refused as a new error (w21/753).
 */
export function inactiveAfterGeneratedCloses(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const written = closeLocations(files, entryPoint);
  const keeps = closeTreeKeeps(files, entryPoint);
  const openedOn = new Map<string, string>();
  for (const directive of directives) {
    if (directive.type === "open" && !openedOn.has(directive.account)) {
      openedOn.set(directive.account, directive.date);
    }
  }
  const closedOn = new Map<string, string>();
  const errors: BeancountError[] = [];
  for (const directive of directives) {
    if (
      directive.type !== "close" ||
      written.has(directive.account) ||
      !keeps(directive.account)
    ) {
      continue;
    }
    const opened = openedOn.get(directive.account);
    if (opened === undefined || opened <= directive.date) {
      closedOn.set(directive.account, directive.date);
      continue;
    }
    // The closest parent whose written close made this one.
    const parent = [...written.keys()]
      .filter((account) => directive.account.startsWith(`${account}:`))
      .sort((a, b) => b.length - a.length)[0];
    const at = parent === undefined ? undefined : written.get(parent);
    errors.push({
      message: `Unopened account ${directive.account} is being closed`,
      code: "E1001",
      phase: "validate",
      hint: null,
      file: at?.file ?? null,
      line: at?.line ?? null,
      column: at ? 1 : null,
      end_line: null,
      end_column: null,
      severity: "error",
    });
  }
  return [
    ...errors,
    ...postingsAfterCloses(directives, closedOn, files, entryPoint),
  ];
}

/**
 * The engine's error at a close of `account` after its first, at that
 * close's line: Beancount's "Duplicate close directive", for a close the
 * engine did not check.
 */
export const alreadyClosed = (
  account: string,
  at: { file: string; line: number },
): BeancountError => ({
  message: `Account ${account} already closed`,
  code: "E1003",
  phase: "validate",
  hint: null,
  file: at.file,
  line: at.line,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

/**
 * The error a close raises for each transaction dated after it, on its first
 * line, for closes the engine did not check: `closedOn` holds each such
 * account's close date. Stock raises it once per account a transaction posts
 * to, however many of its postings do (w31-routine/338). Stock validates what booking
 * kept, so a transaction it refused or failed to book raises none (w31-routine/325).
 */
export function postingsAfterCloses(
  directives: readonly DirectiveJson[],
  closedOn: ReadonlyMap<string, string>,
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  if (closedOn.size === 0) return [];
  const errors: BeancountError[] = [];
  const locate = entryLocator(files, entryPoint);
  for (const directive of directives) {
    if (directive.type !== "transaction" || isUnbookedDirective(directive)) {
      continue;
    }
    const named = new Set(directive.postings.map((posting) => posting.account));
    // Stock reads the accounts an entry names as a set (w31-routine/338).
    const late = [...named].filter((account) => {
      const closed = closedOn.get(account);
      return closed !== undefined && directive.date > closed;
    });
    if (late.length === 0) continue;
    const first = late[0]!;
    const at =
      locate(directive.date, (line) => POSTING.exec(line)?.[1] === first) ??
      // A leg currency_accounts added is on no line of its transaction; the
      // postings it was added to are (w31-routine/313).
      locate(directive.date, (line) =>
        named.has(POSTING.exec(line)?.[1] ?? ""),
      );
    for (const account of late) {
      errors.push({
        message: `Posting to inactive account ${account} on ${directive.date} (closed on ${closedOn.get(account)})`,
        code: "E1003",
        phase: "validate",
        hint: null,
        file: at?.file ?? null,
        line: at?.line ?? null,
        column: at ? 1 : null,
        end_line: null,
        end_column: null,
        severity: "error",
      });
    }
  }
  return errors;
}

/** A pad's header; its date any spelling the lexer reads (w31-routine/107). */
const PAD = new RegExp(
  String.raw`^(${SOURCE_DATE})\s+pad\s+(\S+)\s+(\S+)`,
  "u",
);

/**
 * A pad naming an account after its close. Beancount allows only balances,
 * documents and notes after a close, so a pad is "Invalid reference to
 * inactive account" on its line, as bean-check says it. The engine checks
 * only transactions, so a pad into a closed account, close_tree's or one
 * written, raised nothing (w21/756). Reported once per pad: bean-check
 * repeats it for the padding the pad makes.
 */
export function inactivePads(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const keeps = closeTreeKeeps(files, entryPoint);
  const openedOn = new Map<string, string>();
  const closedOn = new Map<string, string>();
  for (const directive of directives) {
    if (directive.type === "open" && !openedOn.has(directive.account)) {
      openedOn.set(directive.account, directive.date);
    }
  }
  // The first close ends the account for stock; a later one is a duplicate,
  // and a pad between the two still names a closed account. Read from the
  // last, such a pad passed (w31-routine/454). An account opened again after
  // its close is read against that open by `withReopenedAccounts`.
  for (const directive of directives) {
    if (directive.type !== "close" || !keeps(directive.account)) continue;
    const opened = openedOn.get(directive.account);
    const closed = closedOn.get(directive.account);
    if (
      (opened === undefined || opened <= directive.date) &&
      (closed === undefined || directive.date < closed)
    ) {
      closedOn.set(directive.account, directive.date);
    }
  }
  const late = (account: string, date: string) => {
    const closed = closedOn.get(account);
    return closed !== undefined && date > closed;
  };
  const pads = directives.filter(
    (directive): directive is Extract<DirectiveJson, { type: "pad" }> =>
      directive.type === "pad" &&
      (late(directive.account, directive.date) ||
        late(directive.source_account, directive.date)),
  );
  if (pads.length === 0) return [];

  const index = indexBlocks(files);
  const order = includeTraversalOrder(files, entryPoint);
  const claimed = new Set<string>();
  const locate = (pad: Extract<DirectiveJson, { type: "pad" }>) => {
    for (const file of order) {
      for (const block of index.blocks(file)) {
        const key = `${file}\u0000${block.startLine}`;
        const match = PAD.exec(block.text);
        if (
          claimed.has(key) ||
          match === null ||
          sourceDateOf(match[1]!) !== pad.date ||
          match[2] !== pad.account ||
          match[3] !== pad.source_account
        ) {
          continue;
        }
        claimed.add(key);
        return { file, line: block.startLine + 1 };
      }
    }
    return null;
  };
  return pads.flatMap((pad) => {
    const at = locate(pad);
    return [pad.account, pad.source_account]
      .filter((account) => late(account, pad.date))
      .map((account): BeancountError => ({
        message: `Invalid reference to inactive account '${account}'`,
        code: "E1003",
        phase: "validate",
        hint: null,
        file: at?.file ?? null,
        line: at?.line ?? null,
        column: at ? 1 : null,
        end_line: null,
        end_column: null,
        severity: "error",
      }));
  });
}

/** An engine error a close of `account` raises: a posting after it, its balance. */
function raisedByClose(error: BeancountError, account: string): boolean {
  return (
    error.message.startsWith(`Posting to inactive account ${account} on `) ||
    error.message === `Cannot close account ${account} with non-zero balance`
  );
}

/**
 * The engine's errors about a written close close_tree drops, its account not
 * opened when the plugin runs: a posting after it, its balance, and the close
 * of an account never opened, which close_tree allows a parent (w21/775), at
 * each close of it the source writes (w31-routine/310).
 */
export function withoutDroppedCloseErrors(
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const keeps = closeTreeKeeps(files, entryPoint);
  const dropped = [...everyCloseLocation(files, entryPoint)].filter(
    ([account]) => !keeps(account),
  );
  return errors.filter(
    (error) =>
      !dropped.some(
        ([account, written]) =>
          raisedByClose(error, account) ||
          (error.message === `Account ${account} was never opened` &&
            written.some(
              (at) => error.file === at.file && error.line === at.line,
            )),
      ),
  );
}

/**
 * The stream without the closes Beancount's close_tree does not keep: a
 * written close of an account it does not see opened, which its docstring
 * allows a parent (`close Assets:Brokerage` over opened children), and a
 * close the engine made of a child it does not see opened. The engine keeps
 * both, so the account lists, attributes, entry counts and journal named an
 * account nothing opened (w31-routine/310). Read once the errors are settled: a check
 * declared before close_tree still reads the parent's close (w31-routine/205).
 */
export function withoutDroppedCloses(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): DirectiveJson[] {
  if (!directives.some((directive) => directive.type === "close")) {
    return [...directives];
  }
  const keeps = closeTreeKeeps(files, entryPoint);
  return directives.filter(
    (directive) => directive.type !== "close" || keeps(directive.account),
  );
}

/**
 * Whether the engine may keep a close Beancount's close_tree drops: one the
 * source writes of an account close_tree does not see opened, or, with
 * auto_accounts declared after it, one the engine made of a child only
 * auto_accounts opens. BQL then reads the snapshot's stream, which leaves
 * them out, as stock's `#accounts` and `#entries` do (w31-routine/310).
 */
export function closeTreeDropsCloses(
  files: FileMap,
  entryPoint: string,
): boolean {
  const plugins = collectLedgerPlugins(files[entryPoint]);
  const at = plugins.indexOf("beancount.plugins.close_tree");
  if (at === -1) return false;
  const index = indexBlocks(files);
  const written = closeLocations(files, entryPoint, index);
  if (written.size === 0) return false;
  const keeps = closeTreeKeeps(files, entryPoint, index);
  return (
    [...written.keys()].some((account) => !keeps(account)) ||
    (!plugins.slice(0, at).some((name) => OPENS_EVERY_ACCOUNT.has(name)) &&
      plugins.slice(at + 1).some((name) => OPENS_EVERY_ACCOUNT.has(name)))
  );
}

/**
 * The engine's errors about the closes its close_tree made, from a stream
 * validated after the plugins. It closes every child whatever the plugin
 * order, and reads a child opened after its parent's close as never opened,
 * with no location; {@link inactiveAfterGeneratedCloses} reports those closes
 * as Beancount does instead (w21/776).
 */
export function withoutGeneratedCloseErrors(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const written = closeLocations(files, entryPoint);
  const generated = new Set(
    directives.flatMap((directive) =>
      directive.type === "close" && !written.has(directive.account)
        ? [directive.account]
        : [],
    ),
  );
  return errors.filter(
    (error) =>
      ![...generated].some(
        (account) =>
          raisedByClose(error, account) ||
          (error.message === `Account ${account} was never opened` &&
            error.file === null),
      ),
  );
}
