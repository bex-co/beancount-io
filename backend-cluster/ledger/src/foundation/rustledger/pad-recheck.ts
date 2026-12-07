import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { indexBlocks, type BlockIndex } from "./block-index";
import { directiveToText } from "./journal-serialize";
import { padLocator, unusedPadError } from "./pad-tolerance";
import { SOURCE_DATE } from "./source-date";

type Pad = Extract<DirectiveJson, { type: "pad" }>;
type Balance = Extract<DirectiveJson, { type: "balance" }>;

const BALANCE_CODES = new Set(["E2001", "E2002"]);

/** A pad's key: its day, account and source account. */
export function padKey(date: string, account: string, source: string): string {
  return `${date}\0${account}\0${source}`;
}

/** Each pad's kept padding transactions, by pad. */
function paddingByPad(
  paddingTransactions: readonly DirectiveJson[],
): Map<string, DirectiveJson[]> {
  const padded = new Map<string, DirectiveJson[]>();
  for (const transaction of paddingTransactions) {
    if (transaction.type !== "transaction" || transaction.postings.length < 2) {
      continue;
    }
    const key = padKey(
      transaction.date,
      transaction.postings[0].account,
      transaction.postings[1].account,
    );
    padded.set(key, [...(padded.get(key) ?? []), transaction]);
  }
  return padded;
}

/** The currencies a pad's padding filled. */
const currenciesOf = (padding: readonly DirectiveJson[]): Set<string> =>
  new Set(
    padding.flatMap((transaction) =>
      transaction.type === "transaction" && transaction.postings[0]?.units
        ? [transaction.postings[0].units.currency]
        : [],
    ),
  );

const keyOf = (pad: Pad) => padKey(pad.date, pad.account, pad.source_account);

type Spot = [string, number] | [null, null];

const spotKey = (file: string | null, line: number | null) =>
  `${file ?? ""}\0${line ?? ""}`;

/** Pads by key, each key's in stream order. */
export function padsByKey(pads: readonly Pad[]): Map<string, Pad[]> {
  const groups = new Map<string, Pad[]>();
  for (const pad of pads) {
    const group = groups.get(keyOf(pad));
    if (group === undefined) groups.set(keyOf(pad), [pad]);
    else group.push(pad);
  }
  return groups;
}

/**
 * One key's pads, each with where it is written, in the order Beancount's pad
 * plugin meets them: date, then line number whatever the file. It keeps the
 * last pad it meets on an account active, so of twin pads (one day, account
 * and source) the last one pads and lends the padding its meta, and every
 * earlier one is unused (w31-routine/272). `group` is in stream order, and `locate`
 * hands a key's lines out in file order, so each twin is paired with the line
 * its source ID resolves to when `locate` reads the files as the engine loads
 * them (w31-routine/330). Equal lines keep that order.
 */
export function inStockOrder(
  group: readonly Pad[],
  locate: (pad: Pad) => Spot,
): Array<[Pad, Spot]> {
  return group
    .map((pad): [Pad, Spot] => [pad, locate(pad)])
    .sort(([, [, a]], [, [, b]]) => (a ?? 0) - (b ?? 0));
}

/**
 * The pad of each key that Beancount's pad plugin pads from: of twins the
 * last it meets (`inStockOrder`), else the key's one pad. A pad with no twin
 * is never located.
 */
export function padsPaddedFrom(
  pads: readonly Pad[],
  locate: (pad: Pad) => Spot,
): Set<Pad> {
  const from = new Set<Pad>();
  for (const group of padsByKey(pads).values()) {
    from.add(
      group.length < 2
        ? group[0]
        : inStockOrder(group, locate)[group.length - 1][0],
    );
  }
  return from;
}

/**
 * Twin pads that padded. They share their key and the one padding the engine
 * books for it, so each read as used, while Beancount reports every twin but
 * the last it meets unused (`inStockOrder`, w31-routine/272). `before` holds those
 * earlier twins, and `locate` hands each twin its own line.
 */
function padTwins(
  pads: readonly Pad[],
  padding: ReadonlyMap<string, readonly DirectiveJson[]>,
  locate: (pad: Pad) => Spot,
): { before: Set<Pad>; locate: (pad: Pad) => Spot } {
  const before = new Set<Pad>();
  const placed = new Map<Pad, Spot>();
  for (const [key, group] of padsByKey(pads)) {
    if (group.length < 2 || !padding.has(key)) continue;
    const ordered = inStockOrder(group, locate);
    ordered.forEach(([pad, spot], at) => {
      placed.set(pad, spot);
      if (at < ordered.length - 1) before.add(pad);
    });
  }
  // `locate` hands out each written line once: remember every pad's.
  const locateOnce = (pad: Pad): Spot => {
    const spot = placed.get(pad) ?? locate(pad);
    placed.set(pad, spot);
    return spot;
  };
  return { before, locate: locateOnce };
}

/** Each account's latest balance date per currency. */
function lastBalanceDates(
  directives: readonly DirectiveJson[],
): Map<string, Map<string, string>> {
  const last = new Map<string, Map<string, string>>();
  for (const directive of directives) {
    if (directive.type !== "balance") continue;
    const dates = last.get(directive.account) ?? new Map<string, string>();
    const currency = directive.amount.currency;
    if ((dates.get(currency) ?? "") < directive.date) {
      dates.set(currency, directive.date);
    }
    last.set(directive.account, dates);
  }
  return last;
}

/**
 * Whether the pad's account asserts a balance after it in a currency the pad
 * did not fill. Beancount gives a pad only each currency's first balance after
 * it, padded or not, so such a balance is checked on its own; rustledger let
 * the pad cover it too (w21/705).
 */
function assertsOtherCurrency(
  lastBalance: ReadonlyMap<string, ReadonlyMap<string, string>>,
  pad: Pad,
  filled: ReadonlySet<string>,
): boolean {
  for (const [currency, date] of lastBalance.get(pad.account) ?? []) {
    if (date > pad.date && !filled.has(currency)) return true;
  }
  return false;
}

/** `account` and every account above it: `A:B:C`, `A:B`, `A`. */
export function selfAndAncestors(account: string): string[] {
  const parts = account.split(":");
  return parts.map((_, end) => parts.slice(0, end + 1).join(":"));
}

/** The first index in sorted `items` where `after` holds. */
function firstWhere<T>(items: readonly T[], after: (item: T) => boolean) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (after(items[middle])) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * Whether a padding moves a balance rustledger checked without it. rustledger
 * fills a pad's next balance in the same pass that checks the balances, so a
 * balance it reached before the padding was in its running totals passed
 * against a stream the service then serves with that padding merged in
 * (w31-routine/014). That is the pad's own balance when the source sits in the padded
 * account's subtree (a pad from the account itself, or from a child, adds
 * nothing there: bean-check reports `accumulated 0`), and any balance in the
 * padding's currency on a leg's account or above it, dated after the padding
 * and no later than the balance that set its amount (a second pad, filled on a
 * later balance, posting into an account checked first). Beancount checks
 * every balance after its pad plugin has run, over all the padding.
 *
 * Loose on purpose: a ledger it flags only costs the second run, whose
 * balances are checked by the engine against the padding as served.
 */
function movesCheckedBalance(
  directives: readonly DirectiveJson[],
  paddingTransactions: readonly DirectiveJson[],
): boolean {
  if (paddingTransactions.length === 0) return false;
  const balances = new Map<string, Array<{ at: number; balance: Balance }>>();
  const padAt = new Map<string, number>();
  directives.forEach((directive, at) => {
    if (directive.type === "balance") {
      const key = `${directive.account}\0${directive.amount.currency}`;
      const list = balances.get(key) ?? [];
      list.push({ at, balance: directive });
      balances.set(key, list);
    } else if (directive.type === "pad") {
      const key = keyOf(directive);
      if (!padAt.has(key)) padAt.set(key, at);
    }
  });
  for (const transaction of paddingTransactions) {
    if (transaction.type !== "transaction" || transaction.postings.length < 2) {
      continue;
    }
    const [padded, source] = transaction.postings;
    if (padded.units === undefined) continue;
    const pad =
      padAt.get(padKey(transaction.date, padded.account, source.account)) ?? -1;
    const own = balances.get(`${padded.account}\0${padded.units.currency}`);
    const trigger = own?.[firstWhere(own, (entry) => entry.at > pad)]?.balance;
    // No balance found to have set it: every later one may have missed it.
    const until = trigger?.date ?? "9999-12-31";
    for (const posting of transaction.postings) {
      if (posting.units === undefined) continue;
      for (const account of selfAndAncestors(posting.account)) {
        const list = balances.get(`${account}\0${posting.units.currency}`);
        if (list === undefined) continue;
        // A balance is checked at the start of its day, before that day's padding.
        const from = firstWhere(
          list,
          (entry) => entry.balance.date > transaction.date,
        );
        for (let next = from; next < list.length; next += 1) {
          const { balance } = list[next];
          if (balance.date > until) break;
          // The padded leg is what fills its own balance.
          if (balance === trigger && posting === padded) continue;
          return true;
        }
      }
    }
  }
  return false;
}

/** `file`'s source with the blocks written at 1-based `starts` blanked, every other line number kept. */
function withoutBlocks(
  index: BlockIndex,
  file: string,
  source: string,
  starts: readonly number[],
): string {
  const lines = source.split("\n");
  for (const start of starts) {
    const block = index.at(file, start);
    if (block === undefined) continue;
    for (let at = block.startLine; at < block.endLine; at += 1) lines[at] = "";
  }
  return lines.join("\n");
}

/** A block that is a `pad`: its date, any spelling the lexer reads, and the keyword. */
const PAD_BLOCK = new RegExp(String.raw`^${SOURCE_DATE}[ \t]+pad[ \t]`, "u");

/**
 * `files` with every `pad` blanked, every other line number kept, or
 * `undefined` when no file writes one: the ledger as a balance check sees it
 * before any padding (w31-routine/371).
 */
export function withoutPads(files: FileMap): FileMap | undefined {
  const index = indexBlocks(files);
  let blanked: FileMap | undefined;
  for (const [file, source] of Object.entries(files)) {
    const starts = [...index.blocks(file)]
      .filter((block) => block.isDated && PAD_BLOCK.test(block.text))
      .map((block) => block.startLine + 1);
    if (starts.length === 0) continue;
    blanked ??= { ...files };
    blanked[file] = withoutBlocks(index, file, source, starts);
  }
  return blanked;
}

/** What tells two reports of one error apart: its code, words and place. */
export const errorKey = (error: BeancountError) =>
  `${error.code}\0${error.message}\0${error.file ?? ""}\0${error.line ?? ""}`;

/**
 * What an unused pad hides. Beancount pads only the first balance after a pad
 * and checks every later one on its own; rustledger keeps counting a pad it
 * did not need (or that w21/135 dropped as within tolerance), so a later
 * failing balance was neither reported nor given an Off-by (w21/675, w21/676).
 * Each unused pad is reported (E2003), and the ledger is checked again with
 * those pads blanked out, line numbers kept: the balance failures that run
 * adds are the ones the pad had silenced.
 *
 * A pad that filled one currency is used, but its account's balances in
 * another currency are Beancount's own (w21/705). For the second run it is
 * replaced by the padding it did add (`standIns`, written at the end of its
 * file so no line moves): the currencies it filled keep their padding, and the
 * others are checked on their own. Blanking it outright dropped that padding
 * too, and the failures that caused hid one an unused pad had silenced
 * (w21/720).
 *
 * A padding can also move a balance rustledger had already checked: a pad
 * from its own account or a child, or a second pad posting into an account
 * checked before it was filled (`movesCheckedBalance`). Then every used pad
 * is replaced by its padding, so the second run checks each balance against
 * the stream as it is served, as Beancount checks it after its pad plugin
 * (w31-routine/014).
 *
 * rustledger also reports "Multiple pad directives" (E2004) on the next pad
 * after one it still counts as open, an error Beancount does not have: those
 * that do not recur in the second run come back as `cleared` (w21/706).
 *
 * Twin pads share their key and its padding, so neither read as unused: the
 * E2004 stayed and a later failing balance went unchecked. Every twin but the
 * last is unused, as in Beancount (`padTwins`, w31-routine/272). Given `entryPoint`,
 * the files are read in the order the engine loads them, so of twins on one
 * line of two files the one loaded later is the last, as in stock's loader,
 * whatever order the file map lists them in (w31-routine/331).
 *
 * rustledger's checks also close a pad at the second balance in a currency it
 * padded, while its padding, as Beancount's, fills each currency's first
 * balance after the pad: that balance in a later currency failed against a
 * stream that holds its padding. A pad whose padding fills two currencies is
 * replaced by its padding as well (w31-routine/273).
 *
 * The second run is the one that checks each balance against what is served,
 * so its balance verdicts (E2001, E2002) replace the first run's: a failure
 * that does not recur is `cleared`, as the E2004 is. Otherwise a balance
 * after an unused pad, a twin, or two pads on one account kept the amount the
 * first run read with the padding the engine went on adding, beside the one
 * the second run read (w31-routine/273). Only a pad that padded nothing is unused: an
 * "Unused Pad entry" the engine put on a pad whose padding is served, the last
 * twin among them, is `cleared` too.
 *
 * rustledger's checks also skip a pad into or out of an account they read as
 * never opened, though the padding it books is served: one `currency_accounts`
 * opens (w31-routine/313). A pad naming an account in `unchecked` is replaced by its
 * padding too, so its balance is checked with that padding.
 *
 * `reparse` returns the errors rustledger reports for a file map: `files` with
 * the pads blanked and the stand-ins written, or, where balances were checked
 * on a plugin's transformed stream, that stream with `removed` swapped for
 * `standIns` (w21/704). `null` means that check could not run, so the first
 * run's verdicts stand.
 */
export async function errorsHiddenByUnusedPads(
  directives: readonly DirectiveJson[],
  paddingTransactions: readonly DirectiveJson[],
  files: FileMap,
  known: readonly BeancountError[],
  reparse: (
    files: FileMap,
    removed: readonly DirectiveJson[],
    standIns: readonly DirectiveJson[],
  ) => Promise<readonly BeancountError[] | null>,
  unchecked: ReadonlySet<string> = new Set(),
  entryPoint?: string,
): Promise<{ added: BeancountError[]; cleared: BeancountError[] }> {
  const padding = paddingByPad(paddingTransactions);
  const lastBalance = lastBalanceDates(directives);
  const pads = directives.filter(
    (directive): directive is Pad => directive.type === "pad",
  );
  const index = indexBlocks(files);
  const twins = padTwins(pads, padding, padLocator(files, index, entryPoint));
  const unused = pads.filter(
    (pad) => !padding.has(keyOf(pad)) || twins.before.has(pad),
  );
  const used = new Set<string>();
  for (const pad of pads) {
    if (!padding.has(keyOf(pad)) || twins.before.has(pad)) continue;
    const [file, line] = twins.locate(pad);
    if (file !== null) used.add(spotKey(file, line));
  }
  const misread = known.filter(
    (error) =>
      error.code === "E2003" && used.has(spotKey(error.file, error.line)),
  );
  const everyUsed = movesCheckedBalance(directives, paddingTransactions);
  const partly = pads.filter((pad) => {
    const kept = padding.get(keyOf(pad));
    if (kept === undefined || twins.before.has(pad)) return false;
    const filled = currenciesOf(kept);
    return (
      everyUsed ||
      filled.size > 1 ||
      assertsOtherCurrency(lastBalance, pad, filled) ||
      unchecked.has(pad.account) ||
      unchecked.has(pad.source_account)
    );
  });
  if (unused.length === 0 && partly.length === 0) {
    return { added: [], cleared: misread };
  }

  const seen = new Set(known.map(errorKey));
  const added: BeancountError[] = [];
  const starts = new Map<string, number[]>();
  const removed: Pad[] = [];
  const standIns: DirectiveJson[] = [];
  const written = new Map<string, string[]>();
  for (const pad of [...unused, ...partly]) {
    const [file, line] = twins.locate(pad);
    const kept = twins.before.has(pad) ? undefined : padding.get(keyOf(pad));
    if (kept === undefined) {
      const error = unusedPadError(file, line);
      if (!seen.has(errorKey(error))) {
        seen.add(errorKey(error));
        added.push(error);
      }
    }
    if (file !== null && line !== null) {
      const lines = starts.get(file) ?? [];
      lines.push(line);
      starts.set(file, lines);
      removed.push(pad);
      if (kept !== undefined) {
        const texts = written.get(file) ?? [];
        for (const transaction of kept) {
          standIns.push(transaction);
          texts.push(
            directiveToText({ ...transaction, flag: "*" } as DirectiveJson),
          );
        }
        written.set(file, texts);
      }
    }
  }
  if (starts.size === 0) return { added, cleared: misread };
  const blanked: FileMap = { ...files };
  for (const [file, lines] of starts) {
    blanked[file] = withoutBlocks(index, file, files[file], lines);
  }
  for (const [file, texts] of written) {
    blanked[file] = `${blanked[file]}\n${texts.join("\n")}`;
  }

  const rechecked = await reparse(blanked, removed, standIns);
  if (rechecked === null) return { added, cleared: misread };
  for (const error of rechecked) {
    if (!BALANCE_CODES.has(error.code ?? "")) continue;
    if (seen.has(errorKey(error))) continue;
    seen.add(errorKey(error));
    added.push(error);
  }
  const recurring = new Set(rechecked.map(errorKey));
  const cleared = known.filter(
    (error) =>
      ((error.code === "E2004" || BALANCE_CODES.has(error.code ?? "")) &&
        !recurring.has(errorKey(error))) ||
      misread.includes(error),
  );
  return { added, cleared };
}
