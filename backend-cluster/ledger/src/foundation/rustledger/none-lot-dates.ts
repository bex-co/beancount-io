import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { defaultBookingMethod } from "./average-booking";

/**
 * Dates each lot a `"NONE"`-booked account takes, as stock books it
 * (w31-routine/260). Stock matches no lot under `NONE`: `book_reductions` reads
 * every costed posting as an augmentation and gives a cost written without
 * a date its transaction's date. The engine reads a posting that runs
 * against the account's holdings as a reduction and leaves its date out, so
 * after the first sale every later posting of the commodity, buys included,
 * came back undated, and capital gains filed a long-term gain under holding
 * unknown. A written date stays as written.
 *
 * The method is the account's `open`'s, or the ledger's `booking_method`
 * option, read over every `open` before booking as stock's `book` does.
 * Each dated posting gets a new cost; the directive keeps its identity, so
 * its marks and source ID hold. An entry's hash already dates an undated
 * cost on its transaction's day (`entry-hash.ts`), so no ID moves. Remove
 * this when the engine dates them; `scripts/none-lot-dates.ts` shows when.
 *
 * Whether it dated one: the engine's `implicit_prices` read those postings
 * undated, and stock's prices are drawn again (w31-routine/365).
 */
export function dateNoneBookedLots(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): boolean {
  const methods = new Map<string, string>();
  for (const directive of directives) {
    if (directive.type === "open" && directive.booking) {
      methods.set(directive.account, directive.booking);
    }
  }
  const byDefault = defaultBookingMethod(files, entryPoint);
  if (byDefault !== "NONE" && ![...methods.values()].includes("NONE")) {
    return false;
  }
  let dated = false;
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    for (const posting of directive.postings) {
      if (
        posting.cost === undefined ||
        posting.cost.date ||
        posting.units === undefined ||
        (methods.get(posting.account) ?? byDefault) !== "NONE"
      ) {
        continue;
      }
      posting.cost = { ...posting.cost, date: directive.date };
      dated = true;
    }
  }
  return dated;
}
