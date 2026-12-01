import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { headerNarration, indexBlocks } from "./block-index";
import { checkRuns, type CheckRun } from "./check-runs";
import { patternRefusal } from "./pattern-complexity";
import { isUnbookedDirective } from "./plugins/provenance";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { includeTraversalOrder } from "./source-slice";

/** rustledger's own check: once per transaction, with none of the opt-outs. */
const RUSTLEDGER = /^Account '.*' uses multiple currencies: /u;
/** A posting line's account, after its flag if it has one. */
const POSTING = /^\s+(?:[*!&#?%]\s*|[PSTCURM]\s+)?(\S+)/u;
/** An entry's header; its date any spelling the lexer reads (w31/107). */
const HEADER = new RegExp(
  String.raw`^(${SOURCE_DATE})\s+(?:balance\s+(\S+)|txn\b|[*!&#?%PSTCURM](?:\s|$))`,
  "u",
);

type Kind = "units" | "cost";
/**
 * Beancount's sort key for an entry, and where it is written: nowhere for a
 * balance check_drained made after a close close_tree made (line 0).
 */
type Place = {
  date: string;
  order: number;
  line: number;
  seq: number;
  file: string | null;
};

const later = (a: Place, b: Place) =>
  a.date !== b.date
    ? a.date > b.date
    : a.order !== b.order
      ? a.order > b.order
      : a.line !== b.line
        ? a.line > b.line
        : a.seq > b.seq;

/** Beancount reads `onecommodity: FALSE` (or any false value) as an opt-out. */
function optsOut(open: Extract<DirectiveJson, { type: "open" }>): boolean {
  const value = open.meta?.onecommodity;
  return value === false || value === "";
}

/** Whether `pattern` matches `account` from its start, as `re.match` does. */
function matchesFromStart(pattern: RegExp, account: string): boolean {
  pattern.lastIndex = 0;
  return pattern.test(account);
}

/**
 * The accounts Beancount's check refuses, with the commodities it found:
 * units from postings and balances, costs from postings at cost. Skipped are
 * accounts opened `onecommodity: FALSE` or with several currencies, and those
 * the config pattern does not match from their start (`re.match`).
 */
function mixedAccounts(
  entries: readonly DirectiveJson[],
  pattern: RegExp | null,
): Map<Kind, Map<string, string[]>> {
  const skip = new Set<string>();
  for (const entry of entries) {
    if (entry.type !== "open") continue;
    if (
      optsOut(entry) ||
      (pattern !== null && !matchesFromStart(pattern, entry.account)) ||
      entry.currencies.length > 1
    ) {
      skip.add(entry.account);
    }
  }
  const seen = new Map<Kind, Map<string, Set<string>>>([
    ["units", new Map()],
    ["cost", new Map()],
  ]);
  const add = (kind: Kind, account: string, currency: string | undefined) => {
    if (skip.has(account) || !currency) return;
    const byAccount = seen.get(kind)!;
    byAccount.set(account, (byAccount.get(account) ?? new Set()).add(currency));
  };
  for (const entry of entries) {
    if (entry.type === "balance")
      add("units", entry.account, entry.amount.currency);
    // Stock refuses it while booking, before any plugin sees it (w31/203).
    if (entry.type !== "transaction" || isUnbookedDirective(entry)) continue;
    for (const posting of entry.postings) {
      add("units", posting.account, posting.units?.currency);
      add("cost", posting.account, posting.cost?.currency);
    }
  }
  return new Map(
    [...seen].map(([kind, byAccount]) => [
      kind,
      new Map(
        [...byAccount]
          .filter(([, currencies]) => currencies.size > 1)
          .map(([account, currencies]) => [account, [...currencies]]),
      ),
    ]),
  );
}

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
/** A written transaction: where it sorts, its date and narration, its lines. */
type Written = { at: Place; key: string | undefined; lines: string[] };

const entryKey = (date: string, narration: string) =>
  `${date}\u0000${narration}`;

/**
 * The booked entry each written transaction is: the stream's transactions
 * with its date and narration, in order, against the blocks with them in
 * stock's order (line, then include order). A date and narration that more
 * or fewer entries than blocks have (one a plugin made, a header over several
 * lines) pairs none.
 */
function bookedEntries(
  written: readonly Written[],
  entries: readonly DirectiveJson[],
): Map<Written, Transaction> {
  const blocks = new Map<string, Written[]>();
  for (const block of written) {
    if (block.key === undefined) continue;
    const list = blocks.get(block.key);
    if (list === undefined) blocks.set(block.key, [block]);
    else list.push(block);
  }
  const booked = new Map<string, Transaction[]>();
  for (const entry of entries) {
    if (entry.type !== "transaction") continue;
    const key = entryKey(entry.date, entry.narration ?? "");
    if (!blocks.has(key)) continue;
    const list = booked.get(key);
    if (list === undefined) booked.set(key, [entry]);
    else list.push(entry);
  }
  const paired = new Map<Written, Transaction>();
  for (const [key, list] of blocks) {
    const found = booked.get(key);
    if (found?.length !== list.length) continue;
    list
      .sort((a, b) => (later(a.at, b.at) ? 1 : later(b.at, a.at) ? -1 : 0))
      .forEach((block, index) => paired.set(block, found[index]!));
  }
  return paired;
}

/**
 * Where Beancount places each account's error: the last entry, in its order
 * (date, then balances before transactions, then line, not file), that holds
 * the account; for costs, a posting at cost. Pads are expanded after the
 * plugin runs (`PLUGINS_POST`), so no padding is among them. A transaction
 * holds what it booked: one the ledger refused holds nothing, and an elided
 * posting stock dropped for a zero residual is not held (w31/204). One found
 * in no entry holds what its lines name. A zero balance check_drained made
 * before this run sorts on its close's line, the day after (w31/205).
 */
function lastPlaces(
  files: FileMap,
  entryPoint: string,
  mixed: Map<Kind, Map<string, string[]>>,
  { entries, drained }: CheckRun,
): Map<string, Place> {
  const places = new Map<string, Place>();
  if ([...mixed.values()].every((accounts) => accounts.size === 0)) {
    return places;
  }
  const hold = (kind: Kind, account: string, at: Place) => {
    const key = `${kind} ${account}`;
    if (!mixed.get(kind)!.has(account)) return;
    const last = places.get(key);
    if (last === undefined || later(at, last)) places.set(key, at);
  };
  for (const [balance, at] of drained) {
    hold("units", balance.account, {
      date: balance.date,
      order: -1,
      line: at?.line ?? 0,
      seq: -1,
      file: at?.file ?? null,
    });
  }
  const written: Written[] = [];
  const index = indexBlocks(files);
  let seq = 0;
  for (const file of includeTraversalOrder(files, entryPoint)) {
    for (const block of index.blocks(file)) {
      const [header = "", ...lines] = block.text.split("\n");
      const match = HEADER.exec(header);
      if (match === null) continue;
      const [, dated = "", balanced] = match;
      const date = sourceDateOf(dated)!;
      const at = {
        date,
        order: balanced === undefined ? 0 : -1,
        line: block.startLine + 1,
        seq: seq++,
        file,
      };
      if (balanced !== undefined) {
        hold("units", balanced, at);
        continue;
      }
      const narration = headerNarration(block);
      written.push({
        at,
        key: narration === undefined ? undefined : entryKey(date, narration),
        lines,
      });
    }
  }
  const booked = bookedEntries(written, entries);
  for (const block of written) {
    const entry = booked.get(block);
    if (entry !== undefined) {
      if (isUnbookedDirective(entry)) continue;
      for (const posting of entry.postings) {
        hold("units", posting.account, block.at);
        if (posting.cost) hold("cost", posting.account, block.at);
      }
      continue;
    }
    for (const line of block.lines) {
      const account = POSTING.exec(line)?.[1];
      if (account === undefined) continue;
      hold("units", account, block.at);
      if (line.includes("{")) hold("cost", account, block.at);
    }
  }
  return places;
}

/**
 * Beancount's `onecommodity` (`plugin "beancount.plugins.onecommodity"
 * "<pattern>"`, or `pedantic`) refuses an account holding more than one commodity, once per
 * account, on its last entry. rustledger's native check honours none of its
 * opt-outs (an open's `onecommodity: FALSE`, an open naming several
 * currencies, the account pattern), says so once per transaction, without a
 * location, and never checks costs, so a ledger bean-check passes read as
 * broken (w21/736). With the plugin declared, its errors are replaced by
 * Beancount's, computed over the booked stream (`entries`): "More than one currency in account 'X': A,B", and the same for
 * cost currencies.
 */
export function reconcileOneCommodityErrors(
  errors: readonly BeancountError[],
  entries: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  // Each run reads the stream at its place among the plugins: before
  // check_drained, none of its zero balances (w31/205).
  const runs = checkRuns("onecommodity", entries, files, entryPoint);
  if (runs.length === 0) return [...errors];
  const configs = runs.map((run) => run.config);
  let patterns: (RegExp | null)[];
  try {
    // Sticky, so a pattern matches from the account's start, as `re.match`.
    patterns = configs.map((config) =>
      config ? new RegExp(config, "y") : null,
    );
  } catch {
    return [...errors];
  }
  // A pattern too complex to run is reported, and the engine's own check
  // stands, as it does for a pattern that does not compile.
  const refused = configs.flatMap((config) => {
    const refusal = config ? patternRefusal(config, "y") : undefined;
    return refusal === undefined
      ? []
      : [
          {
            message: `Invalid regexp: '${config}' for onecommodity: pattern is ${refusal}`,
            code: "PLUGIN",
            phase: "plugin",
            hint: null,
            file: null,
            line: null,
            column: null,
            end_line: null,
            end_column: null,
            severity: "error",
          } satisfies BeancountError,
        ];
  });
  if (refused.length > 0) return [...errors, ...refused];
  const reconciled = errors.filter((error) => !RUSTLEDGER.test(error.message));
  for (const [index, run] of runs.entries()) {
    const mixed = mixedAccounts(run.entries, patterns[index] ?? null);
    const places = lastPlaces(files, entryPoint, mixed, run);
    for (const [kind, label] of [
      ["units", "currency"],
      ["cost", "cost currency"],
    ] as const) {
      for (const [account, currencies] of mixed.get(kind)!) {
        const at = places.get(`${kind} ${account}`);
        reconciled.push({
          message: `More than one ${label} in account '${account}': ${currencies.join(",")}`,
          code: "PLUGIN",
          phase: "plugin",
          hint: null,
          file: at?.file ?? null,
          line: at?.file ? at.line : null,
          column: at?.file ? 1 : null,
          end_line: null,
          end_column: null,
          severity: "error",
        });
      }
    }
  }
  return reconciled;
}
