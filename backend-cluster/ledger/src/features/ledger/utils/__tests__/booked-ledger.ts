import type { DirectiveJson, PostingJson } from "@rustledger/wasm";
import {
  markUnbookedDirective,
  restoreDirectiveSourceLocations,
} from "@/foundation/rustledger/plugins/provenance";

const HEADER = /^(\d{4}-\d{2}-\d{2}) \* "(.*)"$/;
const OPEN = /^(\d{4}-\d{2}-\d{2}) open (\S+)(?: "(\w+)")?$/;
const POSTING =
  /^ {2}(\S+) (\S+) (\S+)(?: \{(\S+) ([^\s,}]+)(?:, ([\d-]+))?\})?(?: @ (\S+) (\S+))?$/;

/**
 * `text` as the engine's parse hands it over, for tests that cannot boot the
 * engine: each posting on one line with its amount, each cost that takes a lot
 * with that lot's date. One with no date opens a lot, and is dated as booking
 * does. An entry narrated `refused` is one that booking refused.
 */
export function bookedLedger(text: string): { directives: DirectiveJson[] } {
  const directives: DirectiveJson[] = [];
  const places: { filename: string; lineno: number; postingLines: number[] }[] =
    [];
  let postings: PostingJson[] = [];
  text.split("\n").forEach((line, index) => {
    const posting = POSTING.exec(line);
    if (posting) {
      const [, account, number, currency] = posting;
      const [cost, costIn, stated, price, priceIn] = posting.slice(4);
      const date = stated ?? directives.at(-1)?.date;
      postings.push({
        account: account!,
        units: { number: number!, currency: currency! },
        ...(cost && {
          cost: {
            number: { kind: "per_unit", value: cost },
            currency: costIn,
            ...(date && { date }),
          },
        }),
        ...(price && { price: { number: price, currency: priceIn! } }),
      } as PostingJson);
      places.at(-1)?.postingLines.push(index + 1);
      return;
    }
    const open = OPEN.exec(line);
    const header = HEADER.exec(line);
    let directive: DirectiveJson;
    if (open) {
      const [, date, account, booking] = open;
      directive = {
        type: "open",
        date: date!,
        account: account!,
        currencies: [],
        ...(booking && { booking }),
      } as DirectiveJson;
    } else if (header) {
      postings = [];
      const [, date, narration] = header;
      directive = {
        type: "transaction",
        date: date!,
        flag: "*",
        narration: narration!,
        tags: [],
        links: [],
        postings,
      } as unknown as DirectiveJson;
      if (narration === "refused") markUnbookedDirective(directive);
    } else return;
    directives.push(directive);
    places.push({ filename: "main.bean", lineno: index + 1, postingLines: [] });
  });
  restoreDirectiveSourceLocations(directives, places);
  return { directives };
}
