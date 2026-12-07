import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { indexBlocks, type BlockIndex } from "./block-index";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { includeTraversalOrder } from "./source-slice";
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

/**
 * A pad's header, its date, account and source account; its date any
 * spelling the lexer reads (w31-routine/107).
 */
export const PAD_HEADER = new RegExp(
  String.raw`^(${SOURCE_DATE})\s+pad\s+(\S+)\s+(\S+)(\s|$)`,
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
  index: BlockIndex = indexBlocks(files),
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

  const locate = padLocator(files);
  const errors: BeancountError[] = [];
  dropped.forEach((unused, padIndex) => {
    if (!unused) return;
    const [file, line] = locate(directives[padIndex] as Pad);
    errors.push(unusedPadError(file, line));
  });
  return { paddingTransactions: kept, errors, balances };
}
