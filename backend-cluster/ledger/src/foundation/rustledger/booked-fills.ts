import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import type BigNumber from "bignumber.js";
import { transactionPostings } from "./block-index";
import { unbookedTransactions } from "./book-errors";
import {
  elided,
  type InterpolationOptions,
  interpolationOptions,
  toleranceOptions,
  type WrittenTolerances,
  writtenTolerances,
} from "./interpolation-rounding";
import { postingDecimals, type PostingDecimals } from "./posting-syntax-errors";
import { sourceDateOf } from "./source-date";
import { loadedFiles, splitIntoBlocks } from "./source-slice";
import {
  accountAlone,
  blockFinder,
  filled,
  stockCost,
  stockFilled,
  stockWeight,
} from "./total-rounding";
import { stockLotCost } from "./stock-lot-costs";

/**
 * An elided leg beside a sale whose lot booking picks (w31-routine/234).
 *
 * Stock fills an elided leg with the residual of the booked postings, rounded
 * to twice the tolerance its lines as written imply (`booking_full._book`).
 * Beside a sale written `{}`, the lot booking picks gives the sale its
 * weight; the `{}` names no currency, so it widens none, and under
 * `infer_tolerance_from_cost` a price's share is capped at 0.5. rustledger
 * 0.24.0 rounds the leg with an uncapped price share: after
 * `4.5 QAY {101 USD}`, `-4.5 QAY {} @ 500 USD` against `2249.72 USD` booked
 * an elided gains leg `-1800 USD` (0.05 × 500 = 25, a quantum of 50) where
 * stock books `-1795`, and after a `2.00` lot `-2.00 QAY {} @ 240.31 USD`
 * against `480.62 USD` booked `-278.62` where stock books `-279`. Both read
 * the ledger clean, so every balance, BQL query and report showed a gains
 * figure stock does not, and nothing said so. `withStockInterpolation`
 * writes stock's number into an elided leg before booking only where the
 * text fixes every other weight, which a lot booking picks does not.
 *
 * So once the engine has booked the source, {@link withStockBookedFills}
 * reads each transaction that elides one leg, the account alone, beside a
 * cost spec with no per-unit number (`{}`, or a date, label or currency
 * alone) or one booked at 28 digits: a total or compound cost the parse
 * writes at stock's per-unit figure (`stock-lot-costs.ts`, w31-routine/334), or a
 * number written so. It weighs the booked postings as stock does, rounds the
 * residual to the tolerance of the lines as written and, where that differs
 * from the engine's number, writes it after the account (`Income:Gains`
 * becomes `Income:Gains  -1795 USD`). The parse books that source again and BQL reads
 * it, so the stream, the balances and every query hold stock's number; no
 * line moves. It reads a ledger whose entry point sets
 * `infer_tolerance_from_cost`, `use_precise_interpolation` or any
 * `inferred_tolerance_default` above zero, or that buys a lot with a total or
 * compound cost: stock weighs a sale from such a lot rounded to 28 digits
 * where the engine keeps the whole product, which can round the leg the other
 * way at a tie (`-444.17` where the engine booked `-444.18`). A currency's own
 * default rounds the leg in stock only where a line of the transaction names
 * the currency, which a `{}` does not, and in the engine always: under
 * `USD:0.01`, donating `-14 QAPY {}` from a `{19.2072 USD}` lot with the
 * expense leg elided fills `268.9008 USD` in stock and `268.90` in the engine
 * (w31-routine/236). Elsewhere the engine fills the leg as stock does. The verdict stays
 * `total-rounding.ts`', which reads the source as written. Remove the rule
 * when the engine rounds an elided leg as stock does; the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */

/** A transaction block that elides one leg beside a cost booking fills. */
interface Candidate {
  date: string;
  /** The elided posting's 1-based line, and where its account ends. */
  line: number;
  at: number;
  /** Its lines as written, `undefined` when one does not read. */
  written: WrittenTolerances | undefined;
}

/**
 * Inside a single-line `{…}` cost spec, stepping past quoted labels so a
 * `#`, digit run, or operator inside `"…"` never looks like a cost number.
 */
const COST_INNER = String.raw`(?:[^"{}\n]|"(?:[^"\\\n]|\\[^\n])*")*`;

/**
 * A binary arithmetic operator inside a cost spec (`+`, `*`, or a `-`/`/`
 * outside a date `\d{4,}[-/]\d+[-/]\d+` and a futures currency `/…A`).
 */
const COST_EXPR_OP = String.raw`[\d.)][ \t\r]*(?:[+*]|(?<!\d{4,}[-/]\d+)(?:(?<!\d{4,})[-/]|[-/](?!\d+[-/]\d))(?![A-Z0-9'._-]*[A-Z]))`;

/**
 * A total or compound cost spec (`{{`, or `#` inside braces), or a per-unit
 * cost written as a 28-digit literal (with optional commas) or arithmetic
 * expression that may evaluate to 28 digits (w31-routine/580).
 */
const TOTAL_COST_SOURCE = String.raw`\{\{|\{${COST_INNER}(?:#|\d[\d,.]{27}|${COST_EXPR_OP})`;
const TOTAL_COST = new RegExp(TOTAL_COST_SOURCE, "u");

/**
 * A cost spec whose first token is no number (`{}`, `{USD}`, `{/ESZ26}`, a
 * label, a date including 5+-digit years, a `#` with nothing before it), a
 * total or compound cost, or one whose number may run to 28 digits
 * (w31-routine/580). Read only to skip a block that holds none.
 */
const MAY_WEIGH_PAST_TEXT = new RegExp(
  String.raw`${TOTAL_COST_SOURCE}|\{[ \t\r]*(?:[},"A-Z/]|\d{4,}[-/])`,
  "u",
);

/**
 * Whether a cost spec leaves its per-unit number to the lot booking picks,
 * or books one of 28 digits, which stock weighs rounded where the engine
 * keeps the whole product: a total or compound cost the parse writes at
 * stock's figure (`stock-lot-costs.ts`, w31-routine/334), or a number written so.
 */
function weighedPastText(posting: PostingDecimals): boolean {
  const { cost } = posting;
  if (cost === undefined || cost.refused) return false;
  const per = cost.amount?.per;
  return (
    per === undefined ||
    stockLotCost(posting) !== undefined ||
    (!cost.total &&
      !cost.amount!.hashed &&
      filled(per.value.toFixed(Math.max(0, -per.exponent))))
  );
}

/** The last texts {@link fileCandidates} read: every query reads them again. */
const scans = new Map<string, Map<number, Candidate>>();
const SCANS_KEPT = 8;

/**
 * Each transaction of a file's `text` that elides one leg, the account alone,
 * beside a cost spec booking fills, by its first line (1-based).
 */
function fileCandidates(text: string): Map<number, Candidate> {
  let found = scans.get(text);
  if (found !== undefined) return found;
  found = new Map();
  if (MAY_WEIGH_PAST_TEXT.test(text)) {
    for (const block of splitIntoBlocks(text)) {
      if (!block.isDated || !MAY_WEIGH_PAST_TEXT.test(block.text)) continue;
      const postings = transactionPostings(block, postingDecimals);
      if (
        postings === null ||
        !postings.some(({ read }) => weighedPastText(read))
      ) {
        continue;
      }
      const auto = postings.filter(({ read }) => elided(read));
      const date = sourceDateOf(block.text);
      if (auto.length !== 1 || date === undefined) continue;
      found.set(block.startLine + 1, {
        date,
        line: auto[0]!.line,
        at: auto[0]!.read.accountEnd,
        written: writtenTolerances(postings.map(({ read }) => read)),
      });
    }
  }
  if (scans.size >= SCANS_KEPT) scans.delete(scans.keys().next().value!);
  scans.set(text, found);
  return found;
}

/** {@link fileCandidates} of each loaded file, by file and first line. */
function candidates(
  files: FileMap,
  entryPoint: string,
): Map<string, Candidate> {
  const found = new Map<string, Candidate>();
  for (const file of loadedFiles(files, entryPoint)) {
    for (const [line, candidate] of fileCandidates(files[file] ?? "")) {
      found.set(`${file}\u0000${line}`, candidate);
    }
  }
  return found;
}

/**
 * Whether `files` may hold an elided leg {@link withStockBookedFills} writes:
 * read from the text alone, before anything is booked.
 */
export function mayFillBesideBookedCost(
  files: FileMap,
  entryPoint: string,
): boolean {
  return (
    fillOptions(files, entryPoint) !== undefined &&
    candidates(files, entryPoint).size > 0
  );
}

/**
 * The options stock rounds an elided leg under, or `undefined` when the
 * engine fills it as stock does. Without what `withStockInterpolation` reads
 * or a currency's own default above zero, which the engine applies to a
 * currency no line names, it does but beside a lot bought with a total or
 * compound cost, or a cost written with 28 digits, whose weight stock rounds
 * to 28 digits where the engine keeps the whole product.
 */
function fillOptions(
  files: FileMap,
  entryPoint: string,
): InterpolationOptions | undefined {
  const options = toleranceOptions(files[entryPoint]);
  return interpolationOptions(files[entryPoint]) !== undefined ||
    [...options.defaults.values()].some((tolerance) =>
      tolerance.isGreaterThan(0),
    ) ||
    loadedFiles(files, entryPoint).some((file) =>
      TOTAL_COST.test(files[file] ?? ""),
    )
    ? options
    : undefined;
}

/**
 * `files` with stock's number written into each elided leg the engine fills
 * otherwise beside a cost booking fills (see the module comment), or
 * `undefined` when it fills none otherwise. No line moves.
 *
 * `directives` and `errors` are the engine's booking of `files`. `written`
 * is the source as its author wrote it, on the same lines, which the
 * tolerance reads: the parse books a sale the engine splits across lots with
 * the cost currency written into its `{}` (w31-routine/202), which would name it.
 */
export function withStockBookedFills(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
  written: FileMap = files,
): FileMap | undefined {
  const options = fillOptions(files, entryPoint);
  if (options === undefined) return undefined;
  const found = candidates(written, entryPoint);
  if (found.size === 0) return undefined;
  const dates = new Set([...found.values()].map(({ date }) => date));
  const unbooked = new Set(unbookedTransactions(errors, directives));
  // Only a block with a cost spec writes a transaction with a cost, and
  // only such a transaction can be one.
  const find = blockFinder(
    files,
    entryPoint,
    (date, block) => dates.has(date) && block.text.includes("{"),
  );
  const lots = new Map<string, BigNumber>();
  const writes = new Map<string, Array<Candidate & { amount: string }>>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    if (
      !dates.has(directive.date) ||
      !directive.postings.some(({ cost }) => cost !== undefined)
    ) {
      // A sale weighs the 28-digit cost of a lot bought with a total.
      for (const posting of directive.postings) {
        if (posting.cost?.number?.kind === "per_unit_from_total") {
          stockCost(posting, lots);
        }
      }
      continue;
    }
    const costs = directive.postings.map((posting) => stockCost(posting, lots));
    const at = find(directive);
    if (at === null) continue;
    const target = found.get(`${at.file}\u0000${at.line}`);
    if (
      target === undefined ||
      unbooked.has(directive) ||
      costs.includes(null)
    ) {
      continue;
    }
    const left = at.lines.flatMap((line, index) =>
      line.units === undefined ? [index] : [],
    );
    if (left.length !== 1 || !accountAlone(at.lines[left[0]!]!)) continue;
    const auto = left[0]!;
    const weights = directive.postings.map((posting, index) =>
      stockWeight(posting, costs[index], at.lines[index]!),
    );
    const filled = stockFilled(weights, auto, () => target.written, options);
    const [currency, engine] = weights[auto]!;
    if (filled === undefined || filled.value.isEqualTo(engine)) continue;
    const list = writes.get(at.file) ?? [];
    list.push({
      ...target,
      amount: `${filled.value.toFixed(Math.max(0, -filled.exponent))} ${currency}`,
    });
    writes.set(at.file, list);
  }
  if (writes.size === 0) return undefined;
  const result: FileMap = { ...files };
  for (const [file, list] of writes) {
    const lines = files[file]!.split("\n");
    for (const { line, at, amount } of list) {
      const text = lines[line - 1]!;
      lines[line - 1] = `${text.slice(0, at)}  ${amount}${text.slice(at)}`;
    }
    result[file] = lines.join("\n");
  }
  return result;
}
