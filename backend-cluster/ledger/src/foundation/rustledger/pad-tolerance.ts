import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import type { BlockIndex } from "./block-index";
import { withoutDirectivesAboveRefusedLines } from "./parse-refused-directives";
import { withDeclarationsAsRead } from "./parseable-files";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import {
  includeTraversalOrder,
  probeBlocks,
  type SourceBlock,
} from "./source-slice";
import { withStockLines } from "./stock-lines";
import { DEFAULT_TOLERANCE_MULTIPLIER } from "./tolerance-options";

type Balance = Extract<DirectiveJson, { type: "balance" }>;
type Pad = Extract<DirectiveJson, { type: "pad" }>;

/**
 * Beancount's `get_balance_tolerance`: the explicit `~` tolerance, else the
 * asserted amount's last decimal place times twice the ledger's
 * `tolerance_multiplier` (stock 3.2.3 reads it from the options map; the
 * deprecated `inferred_tolerance_multiplier` is its alias), else zero for a
 * whole number.
 */
function balanceTolerance(
  balance: Balance,
  multiplier: BigNumber = DEFAULT_TOLERANCE_MULTIPLIER,
): BigNumber {
  if (balance.tolerance) return new BigNumber(balance.tolerance);
  // The written scale: "100.00" has two places, which BigNumber drops.
  const places = balance.amount.number.split(".")[1]?.length ?? 0;
  return places > 0
    ? multiplier.times(2).times(new BigNumber(10).pow(-places))
    : new BigNumber(0);
}

/** The first balance after `padIndex` on the pad's account in `currency`. */
function triggeringBalance(
  directives: DirectiveJson[],
  padIndex: number,
  account: string,
  currency: string,
): Balance | undefined {
  for (let index = padIndex + 1; index < directives.length; index += 1) {
    const directive = directives[index];
    if (
      directive.type === "balance" &&
      directive.account === account &&
      directive.amount.currency === currency
    ) {
      return directive;
    }
  }
  return undefined;
}

/** rustledger's "Unused Pad entry", for a pad written at `file:line`. */
export function unusedPadError(
  file: string | null,
  line: number | null,
): BeancountError {
  return {
    message: "Unused Pad entry",
    code: "E2003",
    phase: "validate",
    hint: null,
    file,
    line,
    column: line === null ? null : 1,
    end_line: null,
    end_column: null,
    severity: "error",
  };
}

/** A leading UTF-8 byte-order mark, which rustledger drops on load. */
const UTF8_BOM = "\uFEFF";

/**
 * A pad's date written against `pad` (`2026-08-02pad`), which stock's lexer
 * and the engine both read as a pad directive (w31-routine/563).
 */
const GLUED_PAD = withStockLines(
  new RegExp(String.raw`^([ \t]*${SOURCE_DATE})pad(?=[ \t\r])`, "gmu"),
);

/**
 * `source` as the engine reads its pad declarations: any leading UTF-8 BOM
 * dropped, recovered declarations moved to column 0, directives above refused
 * column-0 lines blanked, and a date written against `pad` spaced so
 * `probeBlocks` starts a block for it, every line kept in place
 * (w31-routine/563).
 */
function readForPads(source: string): string {
  if (!source.includes("pad")) return source;
  const body = source.startsWith(UTF8_BOM) ? source.slice(1) : source;
  const recovered = withoutDirectivesAboveRefusedLines(
    withDeclarationsAsRead(body),
    body,
  );
  return recovered.replace(GLUED_PAD, "$1 pad");
}

/**
 * Each file's blocks as the engine reads pad declarations (column-0,
 * recovered, indented, BOM-prefixed, or date-glued), split on first use and
 * kept for the pass, with each file's normalized text so pad blanking in
 * `pad-recheck.ts` drops the exact block located (w21/706, w31-routine/563).
 */
export function indexPadBlocks(files: FileMap) {
  const split = new Map<
    string,
    { text: string; byLine: Map<number, SourceBlock> }
  >();
  const entry = (file: string) => {
    let found = split.get(file);
    if (found === undefined) {
      const raw = files[file] ?? "";
      const text = readForPads(raw);
      const byLine = new Map<number, SourceBlock>();
      if (text.includes("pad")) {
        for (const block of probeBlocks(text)) {
          byLine.set(block.startLine + 1, block);
        }
      }
      found = { text, byLine };
      split.set(file, found);
    }
    return found;
  };
  return {
    /** `file`'s normalized blocks in order (empty when `file` contains no `pad`). */
    blocks: (file: string): Iterable<SourceBlock> =>
      entry(file).byLine.values(),
    /** The normalized block that starts on 1-based `line` of `file`, if one does. */
    at: (file: string, line: number): SourceBlock | undefined =>
      entry(file).byLine.get(line),
    /** `file` normalized by {@link readForPads}. */
    text: (file: string): string => entry(file).text,
  };
}

export type PadBlockIndex = ReturnType<typeof indexPadBlocks>;

/**
 * A pad's header, its date, account and source account; its date any
 * spelling the lexer reads (w31-routine/107), with optional whitespace
 * between date and `pad` and an optional glued `;` comment (w31-routine/563).
 */
export const PAD_HEADER = new RegExp(
  String.raw`^(${SOURCE_DATE})[ \t\r]*pad[ \t\r]+([^\s;]+)[ \t\r]+([^\s;]+)(?:\s|;|$)`,
  "u",
);

const padKey = (date: string, account: string, source: string) =>
  `${date}\0${account}\0${source}`;

/**
 * Where pads are written: `[file, 1-based line]`, matched by header and handed
 * out in file order, so twin pads get a line each. The files are read once for
 * every pad asked about; read again per pad, 4000 pads took seconds (w21/706).
 *
 * Given the entry point, the files are read in the order the engine loads
 * them, the order its stream lists twins in and their source IDs count them:
 * asked in stream order, each twin is handed its own line (w31-routine/330).
 */
export function padLocator(
  files: FileMap,
  index: BlockIndex = indexPadBlocks(files),
  entryPoint?: string,
): (pad: Pad) => [string, number] | [null, null] {
  let written: Map<string, Array<[string, number]>> | undefined;
  return (pad) => {
    if (written === undefined) {
      written = new Map();
      const order =
        entryPoint === undefined
          ? Object.keys(files)
          : includeTraversalOrder(files, entryPoint);
      for (const file of order) {
        for (const block of index.blocks(file)) {
          const header = PAD_HEADER.exec(block.text);
          if (!header) continue;
          const key = padKey(sourceDateOf(header[1]!)!, header[2]!, header[3]!);
          const lines = written.get(key) ?? [];
          lines.push([file, block.startLine + 1]);
          written.set(key, lines);
        }
      }
    }
    return (
      written
        .get(padKey(pad.date, pad.account, pad.source_account))
        ?.shift() ?? [null, null]
    );
  };
}

/**
 * Drop the padding Beancount would not insert. Its pad plugin pads only when
 * the difference exceeds the balance's tolerance and otherwise reports the
 * pad as unused; rustledger pads any non-zero difference, so a 2.00 gap under
 * `~ 5.00` was padded away and no error was raised (w21/135). A pad left with
 * no padding gets rustledger's own "Unused Pad entry" (E2003), as an exactly
 * zero difference already does.
 *
 * `multiplier` is the ledger's effective `tolerance_multiplier`, which
 * Beancount's inferred tolerance scales with: under a zero multiplier a 0.01
 * gap on a 2-place assertion pads, and under a wide one a gap inside the
 * widened tolerance leaves the pad unused. The caller reads it from the entry
 * point, as the transaction-balance precheck does. `directives` is the sorted
 * stream without padding, as the merge sees it. `balances` maps each kept
 * padding to the balance it fills, an object of `directives`.
 */
export function dropPaddingWithinTolerance(
  directives: DirectiveJson[],
  paddingTransactions: DirectiveJson[],
  files: FileMap,
  multiplier: BigNumber = DEFAULT_TOLERANCE_MULTIPLIER,
  entryPoint?: string,
): {
  paddingTransactions: DirectiveJson[];
  errors: BeancountError[];
  balances: Map<DirectiveJson, Balance>;
} {
  const balances = new Map<DirectiveJson, Balance>();
  if (paddingTransactions.length === 0) {
    return { paddingTransactions, errors: [], balances };
  }
  const kept: DirectiveJson[] = [];
  const dropped = new Map<number, boolean>();
  // The first pad of each date and account pair, found once for all padding.
  const padIndexes = new Map<string, number>();
  directives.forEach((directive, index) => {
    if (directive.type !== "pad") return;
    const key = padKey(
      directive.date,
      directive.account,
      directive.source_account,
    );
    if (!padIndexes.has(key)) padIndexes.set(key, index);
  });
  for (const transaction of paddingTransactions) {
    const posting =
      transaction.type === "transaction" ? transaction.postings[0] : undefined;
    const padIndex =
      posting && transaction.type === "transaction"
        ? (padIndexes.get(
            padKey(
              transaction.date,
              posting.account,
              transaction.postings[1]?.account ?? "",
            ),
          ) ?? -1)
        : -1;
    const balance =
      padIndex >= 0 && posting?.units
        ? triggeringBalance(
            directives,
            padIndex,
            posting.account,
            posting.units.currency,
          )
        : undefined;
    if (
      balance &&
      // A posting the engine could not fill has an empty number (w31-routine/218).
      posting?.units?.number &&
      new BigNumber(posting.units.number)
        .abs()
        .isLessThanOrEqualTo(balanceTolerance(balance, multiplier))
    ) {
      if (!dropped.has(padIndex)) dropped.set(padIndex, true);
      continue;
    }
    if (padIndex >= 0) dropped.set(padIndex, false);
    kept.push(transaction);
    if (balance) balances.set(transaction, balance);
  }

  const locate = padLocator(files, undefined, entryPoint);
  const errors: BeancountError[] = [];
  dropped.forEach((unused, padIndex) => {
    if (!unused) return;
    const [file, line] = locate(directives[padIndex] as Pad);
    errors.push(unusedPadError(file, line));
  });
  return { paddingTransactions: kept, errors, balances };
}
