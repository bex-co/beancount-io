import BigNumber from "bignumber.js";
import type { DirectiveJson, FileMap, PostingJson } from "@rustledger/wasm";
import { divideWithPythonDecimalContext } from "./decimal-context";
import { loadedFiles } from "./source-slice";
import { blockFinder, filled, stockCost } from "./total-rounding";

/**
 * The per-unit figure stock Beancount holds for a posting written with a
 * total, where the engine's differs (w31/265).
 *
 * Stock divides a `@@` total price by the posting's `|units|` when it parses
 * it, and a `{{…}}` total cost (or the total a `{per # total}` cost adds up
 * to) when it books it, each in Python's `Decimal` context: 28 significant
 * digits. rustledger 0.24.0 divides in `rust_decimal`, which keeps up to 29
 * digits and at most 28 places, so a quotient below 0.1 keeps fewer than 28.
 * The journal read the engine's figure: `-0.333 AAA {} @@ 5.00 USD` priced
 * `15.015015015015015015015015015` where stock reads
 * `15.01501501501501501501501502`, `-3 AAA {} @@ 0.10 USD` priced
 * `0.0333333333333333333333333333` where stock reads
 * `0.03333333333333333333333333333`, and `6 AAA {{10.00 USD}}` cost
 * `1.6666666666666666666666666667` where stock reads
 * `1.666666666666666666666666667`. Rounding the engine's text cannot restore
 * a digit it never kept, so each figure is divided again from the total: a
 * cost's from the `total` the engine's stream carries, and a price's from the
 * `@@` line in the transaction's source block, since the stream carries the
 * per-unit price alone. A later sale from a lot bought with a total books
 * the lot's cost, so it reads stock's figure too.
 *
 * The parse marks each posting whose figure differs
 * ({@link markStockPerUnitFigures}), and the journal's readers show the mark
 * in place of the engine's figure. The stream itself keeps the engine's
 * numbers: entry IDs hash them, the lots match on them, and
 * `directiveToText` writes them back for the engine to read. A `@` price, a
 * per-unit cost and a total that divides exactly read as before. The parse
 * books a lot bought with a total at stock's figure (`stock-lot-costs.ts`,
 * w31/334), so a cost is marked only where that figure runs past the 28
 * places the engine holds.
 */

interface Figures {
  cost?: string;
  price?: string;
}

/**
 * One posting's marks as they cross the worker boundary: the directive's and
 * the posting's index in the stream, and the cost and price stock reads.
 */
export type StockPerUnitMark = [
  directive: number,
  posting: number,
  cost: string | null,
  price: string | null,
];

const marks = new WeakMap<PostingJson, Figures>();

/** Stock's per-unit cost of `posting`, where the engine's differs. */
export function stockPerUnitCost(posting: PostingJson): string | undefined {
  return marks.get(posting)?.cost;
}

/** Stock's per-unit price of `posting`, where the engine's differs. */
export function stockPerUnitPrice(posting: PostingJson): string | undefined {
  return marks.get(posting)?.price;
}

/** A rounded quotient as Python's `str` spells it: 28 significant digits. */
function roundedText(quotient: BigNumber): string {
  return quotient.toFixed(Math.max(0, 27 - (quotient.e ?? 0)));
}

function mark(posting: PostingJson, figures: Figures): void {
  marks.set(posting, { ...marks.get(posting), ...figures });
}

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

/** Whether a posting's price may be the engine's division of a total. */
const dividedPrice = (posting: PostingJson): boolean =>
  posting.price !== undefined &&
  posting.units !== undefined &&
  filled(posting.price.number);

/**
 * Mark each posting of `directives`, the parse's stream, whose per-unit cost
 * or price stock reads otherwise (see the module comment). `files` is the
 * source as written.
 */
export function markStockPerUnitFigures(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): void {
  // Costs, in stream order: a sale books the lot an earlier entry bought.
  const lots = new Map<string, BigNumber>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    for (const posting of directive.postings) {
      const cost = stockCost(posting, lots);
      if (cost?.differs) mark(posting, { cost: roundedText(cost.perUnit) });
    }
  }

  // Prices: only a figure that used all of the engine's precision can be a
  // quotient that does not end, and only a `@@` line divides one.
  const priced = directives.filter(
    (directive): directive is Transaction =>
      directive.type === "transaction" && directive.postings.some(dividedPrice),
  );
  if (
    priced.length === 0 ||
    !loadedFiles(files, entryPoint).some((file) => files[file]?.includes("@@"))
  ) {
    return;
  }
  const find = blockFinder(files, entryPoint, (_, block) =>
    block.text.includes("@@"),
  );
  for (const directive of priced) {
    const at = find(directive);
    if (at === null) continue;
    directive.postings.forEach((posting, index) => {
      if (!dividedPrice(posting)) return;
      const { price, units } = at.lines[index]!;
      // A sale split across lots is one line: its units are the line's.
      if (!price?.total || price.number === undefined || units === undefined) {
        return;
      }
      if (units.isZero()) return;
      const quotient = divideWithPythonDecimalContext(
        price.number,
        units.abs(),
      );
      if (quotient.times(units.abs()).isEqualTo(price.number)) return;
      const text = roundedText(quotient);
      if (text !== posting.price!.number) mark(posting, { price: text });
    });
  }
}

/** The marks on `directives`, for the snapshot to carry across the worker. */
export function captureStockPerUnitFigures(
  directives: readonly DirectiveJson[],
): StockPerUnitMark[] {
  const captured: StockPerUnitMark[] = [];
  directives.forEach((directive, at) => {
    if (directive.type !== "transaction") return;
    directive.postings.forEach((posting, index) => {
      const figures = marks.get(posting);
      if (figures === undefined) return;
      captured.push([at, index, figures.cost ?? null, figures.price ?? null]);
    });
  });
  return captured;
}

/** Restore the marks on the fresh objects created by postMessage. */
export function restoreStockPerUnitFigures(
  directives: readonly DirectiveJson[],
  captured: readonly StockPerUnitMark[],
): void {
  for (const [at, index, cost, price] of captured) {
    const directive = directives[at];
    if (directive?.type !== "transaction") continue;
    const posting = directive.postings[index];
    if (posting === undefined) continue;
    mark(posting, {
      ...(cost === null ? {} : { cost }),
      ...(price === null ? {} : { price }),
    });
  }
}
