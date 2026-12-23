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
 * cost on its transaction's day (`entry-hash.ts`), so no ID moves. Since
 * 0.25 the engine dates the lots a booked transaction takes (w6/m14), but a
 * transaction it refuses keeps its cost undated, and the journal lists that
 * one with its postings; remove this when the engine dates those too.
 */
export function dateNoneBookedLots(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): void {
  const methods = new Map<string, string>();
  for (const directive of directives) {
    if (directive.type === "open" && directive.booking) {
      methods.set(directive.account, directive.booking);
    }
  }
  const byDefault = defaultBookingMethod(files, entryPoint);
  if (byDefault !== "NONE" && ![...methods.values()].includes("NONE")) return;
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
    }
  }
}
