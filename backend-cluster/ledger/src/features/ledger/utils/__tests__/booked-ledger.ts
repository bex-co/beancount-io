import type { DirectiveJson, PostingJson } from "@rustledger/wasm";
import {
  locateDirective,
  markUnbookedDirective,
} from "@/foundation/rustledger/plugins/provenance";

const HEADER = /^(\d{4}-\d{2}-\d{2}) \* "(.*)"$/;
const OPEN = /^(\d{4}-\d{2}-\d{2}) open (\S+)(?: "(\w+)")?$/;
const POSTING =
  /^ {2}(\S+) (\S+) (\S+)(?: \{(\S+) ([^\s,}]+)(?:, ([\d-]+))?\})?(?: @ (\S+) (\S+))?$/;

/**
 * `text` as the engine's parse hands it over, for tests that cannot boot the
 * engine: each posting on one line with its amount, each cost that is booked
 * with its lot's date. An entry narrated `refused` is one that booking refused.
 */
export function bookedLedger(text: string): { directives: DirectiveJson[] } {
  const directives: DirectiveJson[] = [];
  let postings: PostingJson[] = [];
  text.split("\n").forEach((line, index) => {
    const posting = POSTING.exec(line);
    if (posting) {
      const [, account, number, currency] = posting;
      const [cost, costIn, date, price, priceIn] = posting.slice(4);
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
    locateDirective(directive, "main.bean", index + 1);
    directives.push(directive);
  });
  return { directives };
}
