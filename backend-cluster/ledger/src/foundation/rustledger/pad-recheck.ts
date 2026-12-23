import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  indexPadBlocks,
  padLocator,
  unusedPadError,
  type PadBlockIndex,
} from "./pad-tolerance";
import { SOURCE_DATE } from "./source-date";

type Pad = Extract<DirectiveJson, { type: "pad" }>;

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

/** `account` and every account above it: `A:B:C`, `A:B`, `A`. */
export function selfAndAncestors(account: string): string[] {
  const parts = account.split(":");
  return parts.map((_, end) => parts.slice(0, end + 1).join(":"));
}

/** `file`'s source with the blocks written at 1-based `starts` blanked, every other line number kept. */
function withoutBlocks(
  index: PadBlockIndex,
  file: string,
  starts: readonly number[],
): string {
  const lines = index.text(file).split("\n");
  for (const start of starts) {
    const block = index.at(file, start);
    if (block === undefined) continue;
    for (let at = block.startLine; at < block.endLine; at += 1) lines[at] = "";
  }
  return lines.join("\n");
}

/** A block that is a `pad`: its date, any spelling the lexer reads, and the keyword. */
const PAD_BLOCK = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t\r]*pad[ \t\r]`,
  "u",
);

/**
 * `files` with every `pad` blanked, every other line number kept, or
 * `undefined` when no file writes one: the ledger as a balance check sees it
 * before any padding (w31-routine/371).
 */
export function withoutPads(files: FileMap): FileMap | undefined {
  const index = indexPadBlocks(files);
  let blanked: FileMap | undefined;
  for (const file of Object.keys(files)) {
    const starts = [...index.blocks(file)]
      .filter((block) => block.isDated && PAD_BLOCK.test(block.text))
      .map((block) => block.startLine + 1);
    if (starts.length === 0) continue;
    blanked ??= { ...files };
    blanked[file] = withoutBlocks(index, file, starts);
  }
  return blanked;
}

/** What tells two reports of one error apart: its code, words and place. */
export const errorKey = (error: BeancountError) =>
  `${error.code}\0${error.message}\0${error.file ?? ""}\0${error.line ?? ""}`;

/**
 * The unused pads Beancount reports. Twin pads share their key and its
 * padding, so neither read as unused: every twin but the last is unused, as
 * in Beancount (`padTwins`, w31-routine/272). Given `entryPoint`, the files
 * are read in the order the engine loads them, so of twins on one line of two
 * files the one loaded later is the last, as in stock's loader, whatever
 * order the file map lists them in (w31-routine/331). Each unused pad is
 * reported (E2003) as `added`, and an "Unused Pad entry" the engine put on a
 * pad whose padding is served, the last twin among them, comes back as
 * `cleared`.
 *
 * rustledger 0.24 also kept counting a pad it did not need, closed a pad at
 * the second balance in a currency it padded, skipped a pad naming an account
 * `currency_accounts` opens, and checked a balance before padding it filled
 * in the same pass, so the ledger was checked again with those pads blanked
 * or replaced by their padding, and that run's balance verdicts replaced the
 * first's (w21/675, w21/705, w21/706, w21/720, w31-routine/014,
 * w31-routine/273, w31-routine/313). Since 0.25 the engine's own verdicts
 * are stock's, and that run is gone (w6/m14).
 */
export function errorsHiddenByUnusedPads(
  directives: readonly DirectiveJson[],
  paddingTransactions: readonly DirectiveJson[],
  files: FileMap,
  known: readonly BeancountError[],
  entryPoint?: string,
): { added: BeancountError[]; cleared: BeancountError[] } {
  const padding = paddingByPad(paddingTransactions);
  const pads = directives.filter(
    (directive): directive is Pad => directive.type === "pad",
  );
  const twins = padTwins(
    pads,
    padding,
    padLocator(files, indexPadBlocks(files), entryPoint),
  );
  const unused = pads.filter(
    (pad) => !padding.has(keyOf(pad)) || twins.before.has(pad),
  );
  const used = new Set<string>();
  for (const pad of pads) {
    if (!padding.has(keyOf(pad)) || twins.before.has(pad)) continue;
    const [file, line] = twins.locate(pad);
    if (file !== null) used.add(spotKey(file, line));
  }
  const cleared = known.filter(
    (error) =>
      error.code === "E2003" && used.has(spotKey(error.file, error.line)),
  );
  const seen = new Set(known.map(errorKey));
  const added: BeancountError[] = [];
  for (const pad of unused) {
    const [file, line] = twins.locate(pad);
    const error = unusedPadError(file, line);
    if (seen.has(errorKey(error))) continue;
    seen.add(errorKey(error));
    added.push(error);
  }
  return { added, cleared };
}
