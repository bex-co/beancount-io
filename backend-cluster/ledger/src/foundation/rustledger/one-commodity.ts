import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { headerNarration, indexBlocks } from "./block-index";
import { checkRuns, type CheckRun } from "./check-runs";
import { compilePluginPattern, matchesFromStart } from "./plugin-pattern";
import { scanDirectives } from "./plugins/collect-plugins";
import { isUnbookedDirective } from "./plugins/provenance";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { includeTraversalOrder } from "./source-slice";
import { withStockLines } from "./stock-lines";

const PLUGIN = "beancount.plugins.onecommodity";

/** rustledger's own check: once per transaction, with none of the opt-outs. */
const RUSTLEDGER = withStockLines(
  // Since 0.25 in Beancount's words, which the check below reports, and a
  // refused regex of its own beside stock's (w6/m14).
  /^(?:Account '.*' uses multiple currencies: |More than one (?:cost )?currency in account '.*': |Invalid regular expression for onecommodity: )/u,
);
/** A posting line's account, after its flag if it has one. */
const POSTING = /^\s+(?:[*!&#?%]\s*|[PSTCURM]\s+)?(\S+)/u;
/** An entry's header; its date any spelling the lexer reads (w31-routine/107). */
const HEADER = new RegExp(
  String.raw`^(${SOURCE_DATE})\s+(?:balance\s+(\S+)|txn\b|[*!&#?%PSTCURM](?:\s|$))`,
  "u",
);
/** An `open`'s header, and the account it opens. */
const OPEN = new RegExp(String.raw`^${SOURCE_DATE}\s+open\s+(\S+)`, "u");
/** The opt-out's line in an `open`, and the first character of its value. */
const OPT_OUT = withStockLines(/^[ \t]+onecommodity:[ \t]*(.)?/mu);
/** A zero, as the engine writes a number. */
const ZERO = /^-?0+(?:\.0+)?$/u;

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

type Open = Extract<DirectiveJson, { type: "open" }>;
/**
 * The first character of the `onecommodity` value the account's `open`
 * writes (`""` for none), `undefined` when it writes no such line, or `null`
 * when the open is not in the source.
 */
type WrittenOptOut = (open: Open) => string | undefined | null;

/**
 * Beancount skips an account whose open has `not meta.get("onecommodity",
 * True)`: a value Python reads as false. That is `FALSE`, `NULL` or no value
 * (`None`), `""`, and a zero number or amount (`0`, `-0.00`, `1 - 1`, `0
 * USD`); the text `"0"` or `"FALSE"` is not (w31-routine/317). The engine writes a
 * number as text, so a zero is told from the text by how the open writes it.
 * A value the open does not write came from `pushmeta`, which stock gives
 * transactions alone.
 */
function optsOut(open: Open, written: WrittenOptOut): boolean {
  const meta = open.meta ?? {};
  if (!Object.hasOwn(meta, "onecommodity")) return false;
  const first = written(open);
  if (first === undefined) return false;
  const value = meta.onecommodity ?? null;
  if (value === null || value === false || value === "") return true;
  if (value === true) return false;
  if (typeof value === "object") return ZERO.test(value.number);
  return ZERO.test(value) && first !== '"';
}

/** {@link WrittenOptOut} over the files the entry point loads. */
function writtenOptOuts(files: FileMap, entryPoint: string): WrittenOptOut {
  let opens: Map<string, string> | undefined;
  return (open) => {
    if (opens === undefined) {
      opens = new Map();
      const index = indexBlocks(files);
      for (const file of includeTraversalOrder(files, entryPoint)) {
        for (const block of index.blocks(file)) {
          const account = OPEN.exec(block.text)?.[1];
          if (account !== undefined && !opens.has(account)) {
            opens.set(account, block.text);
          }
        }
      }
    }
    const text = opens.get(open.account);
    if (text === undefined) return null;
    const line = OPT_OUT.exec(text);
    return line === null ? undefined : (line[1] ?? "");
  };
}

/** A run's pattern (`null`: every account), or the error that stops the run. */
type RunPattern =
  | { regex: RegExp | null }
  /** Python refuses the pattern, and stock's plugin fails. */
  | { failed: BeancountError }
  /** Python compiles it, and this check cannot run it. */
  | { unrunnable: BeancountError };

const pluginError = (
  message: string,
  at?: { file: string | null; line: number },
): BeancountError => ({
  message,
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

/**
 * The accounts Beancount's check refuses, with the commodities it found:
 * units from postings and balances, costs from postings at cost. Skipped are
 * accounts opened with a false `onecommodity` ({@link optsOut}) or with
 * several currencies, and those the config pattern does not match from their
 * start (`re.match`).
 */
function mixedAccounts(
  entries: readonly DirectiveJson[],
  pattern: RegExp | null,
  written: WrittenOptOut,
): Map<Kind, Map<string, string[]>> {
  const skip = new Set<string>();
  for (const entry of entries) {
    if (entry.type !== "open") continue;
    if (
      optsOut(entry, written) ||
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
    // Stock refuses it while booking, before any plugin sees it (w31-routine/203).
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
 * posting stock dropped for a zero residual is not held (w31-routine/204). One found
 * in no entry holds what its lines name. A zero balance check_drained made
 * before this run sorts on its close's line, the day after (w31-routine/205).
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
 * "<pattern>"`, or `pedantic`) refuses an account holding more than one
 * commodity, once per account, on its last entry. rustledger's native check
 * honours none of its opt-outs (an open's `onecommodity: FALSE`, an open
 * naming several currencies, the account pattern), says so once per
 * transaction, without a location, and never checks costs, so a ledger
 * bean-check passes read as broken (w21/736). With the plugin declared, its
 * errors are replaced by Beancount's, computed over the booked stream
 * (`entries`): "More than one currency in account 'X': A,B", and the same for
 * cost currencies.
 *
 * The pattern is read as `re.compile(pattern).match` reads it (w31-routine/317). One
 * Python refuses fails stock's plugin, which then checks nothing: its error
 * goes on the `plugin` line. One Python compiles and this check cannot run
 * (too complex, or a construct with no faithful form) is reported, and the
 * engine's own check stands.
 */
export function reconcileOneCommodityErrors(
  errors: readonly BeancountError[],
  entries: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  // Each run reads the stream at its place among the plugins: before
  // check_drained, none of its zero balances (w31-routine/205).
  const runs = checkRuns("onecommodity", entries, files, entryPoint);
  if (runs.length === 0) return [...errors];
  // A run with a config is its own declaration; a bundle's has none.
  const lines = scanDirectives(files[entryPoint] ?? "")
    .plugins.filter(
      (plugin) => plugin.name === PLUGIN && plugin.config !== null,
    )
    .map((plugin) => plugin.line);
  let declared = 0;
  const patterns = runs.map(({ config }): RunPattern => {
    const line = config === null ? undefined : lines[declared++];
    if (!config) return { regex: null };
    const read = compilePluginPattern(config);
    if ("refused" in read) {
      const at = line === undefined ? undefined : { file: entryPoint, line };
      return {
        failed: pluginError(
          `Error applying plugin "${PLUGIN}": invalid regexp '${config}': ${read.refused}`,
          at,
        ),
      };
    }
    if ("unrunnable" in read) {
      return {
        unrunnable: pluginError(
          `Invalid regexp: '${config}' for onecommodity: pattern ${read.unrunnable}`,
        ),
      };
    }
    return read;
  });
  const unrunnable = patterns.flatMap((read) =>
    "unrunnable" in read ? [read.unrunnable] : [],
  );
  if (unrunnable.length > 0) {
    const failed = patterns.flatMap((read) =>
      "failed" in read ? [read.failed] : [],
    );
    return [...errors, ...failed, ...unrunnable];
  }
  const reconciled = errors.filter((error) => !RUSTLEDGER.test(error.message));
  const written = writtenOptOuts(files, entryPoint);
  for (const [index, run] of runs.entries()) {
    const read = patterns[index]!;
    if ("failed" in read) {
      reconciled.push(read.failed);
      continue;
    }
    if (!("regex" in read)) continue;
    const mixed = mixedAccounts(run.entries, read.regex, written);
    const places = lastPlaces(files, entryPoint, mixed, run);
    for (const [kind, label] of [
      ["units", "currency"],
      ["cost", "cost currency"],
    ] as const) {
      for (const [account, currencies] of mixed.get(kind)!) {
        reconciled.push(
          pluginError(
            `More than one ${label} in account '${account}': ${currencies.join(",")}`,
            places.get(`${kind} ${account}`),
          ),
        );
      }
    }
  }
  return reconciled;
}
