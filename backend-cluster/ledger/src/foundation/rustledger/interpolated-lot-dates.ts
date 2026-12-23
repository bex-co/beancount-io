import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  headerNarration,
  indexBlocks,
  transactionPostings,
} from "./block-index";
import { entryKey } from "./book-errors";
import { postingDecimals } from "./posting-syntax-errors";
import { sourceDateOf } from "./source-date";
import { includeTraversalOrder, isTransactionBlock } from "./source-slice";
import { withStockLines } from "./stock-lines";

/**
 * A posting line, flagged or not, whose cost spec follows its account, or a
 * currency alone (`HOOL`, `/6E`): text with none leaves no units out. A fast
 * path only, so it errs wide; the posting parse decides.
 */
const UNITS_LEFT_OUT = withStockLines(
  /^[ \t]+(?:\S[ \t]+)?[^\s:]+:\S*[ \t]+(?:[^\s{]+[ \t]*)?\{/mu,
);

/**
 * Takes the date off each lot whose units a transaction leaves out, as stock
 * books it (w6/m14). Stock fills the units after booking
 * (`interpolate_group`), with a cost that has no date, so
 * `Assets:Broker  {110.00 USD}` against `-550.00 USD` books 5 units at
 * 110.00 USD with no date, and so does a sale written that way. Since 0.25 the
 * engine dates them, the transaction's date for a buy and the lot's for a
 * sale, so the journal and `cost_date` read a date stock never gives.
 *
 * A transaction is found by its date and narration; one whose source writes
 * two transactions alike, or the account on another posting, is left as the
 * engine booked it. A date written in the cost spec stays. In place, so each
 * directive keeps its identity.
 */
export function undateInterpolatedLots(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): void {
  if (!Object.values(files).some((source) => UNITS_LEFT_OUT.test(source))) {
    return;
  }
  const index = indexBlocks(files);
  /** Each transaction's accounts whose units it leaves out, by its key. */
  const leftOut = new Map<string, Set<string> | null>();
  for (const file of includeTraversalOrder(files, entryPoint)) {
    for (const block of index.blocks(file)) {
      if (!isTransactionBlock(block)) continue;
      const date = sourceDateOf(block.text);
      const narration = headerNarration(block);
      if (date === undefined || narration === undefined) continue;
      const key = entryKey(date, narration);
      if (leftOut.has(key)) {
        leftOut.set(key, null);
        continue;
      }
      const postings = transactionPostings(block, postingDecimals) ?? [];
      const accounts = new Set(
        postings
          .filter(
            ({ read }) =>
              read.units.number === undefined &&
              read.cost !== undefined &&
              read.cost.date === undefined &&
              !read.cost.refused &&
              postings.filter((other) => other.read.account === read.account)
                .length === 1,
          )
          .map(({ read }) => read.account),
      );
      leftOut.set(key, accounts.size > 0 ? accounts : null);
    }
  }
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const accounts = leftOut.get(
      entryKey(directive.date, directive.narration ?? ""),
    );
    if (!accounts) continue;
    for (const posting of directive.postings) {
      if (!accounts.has(posting.account) || !posting.cost?.date) continue;
      const { date: _date, ...cost } = posting.cost;
      posting.cost = cost;
    }
  }
}
