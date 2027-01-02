import type { DirectiveJson, PostingJson } from "@rustledger/wasm";
import BigNumber from "bignumber.js";
import {
  markUnbookedDirective,
  restoreDirectiveSourceLocations,
} from "@/foundation/rustledger/plugins/provenance";

const HEADER = /^(\d{4}-\d{2}-\d{2}) \* "(.*)"$/;
const OPEN =
  /^(\d{4}-\d{2}-\d{2}) open (\S+)(?: ([A-Z]+(?:,[A-Z]+)*))?(?: "(\w+)")?$/;
const PAD = /^(\d{4}-\d{2}-\d{2}) pad (\S+) (\S+)$/;
const BALANCE = /^(\d{4}-\d{2}-\d{2}) balance (\S+) +(\S+)(?: ~ (\S+))? (\S+)$/;
const PRICE = /^(\d{4}-\d{2}-\d{2}) price (\S+) (\S+) ([A-Z]+)$/;
const POSTING =
  /^ {2}(\S+) (\S+) (\S+)(?: \{(\S+) ([^\s,}]+)(?:, ([\d-]+))?\})?(?: @ (\S+) (\S+))?$/;
const NO_AMOUNT = /^ {2}([A-Z]\S+)$/;

/**
 * What `postings` leave for one to `account` with no amount, by currency,
 * rounded to the decimals of the amount that has the fewest in it.
 */
function filledIn(account: string, postings: PostingJson[]): PostingJson[] {
  const left = new Map<string, BigNumber>();
  for (const { units, cost, price } of postings) {
    const per = cost ? (cost.number as { value: string }).value : price?.number;
    const currency = (cost ?? price ?? units!).currency!;
    const weight = new BigNumber(units!.number!).times(per ?? 1);
    left.set(currency, (left.get(currency) ?? new BigNumber(0)).minus(weight));
  }
  const rounded = (number: BigNumber, currency: string) => {
    const places = postings
      .filter(({ units }) => units!.currency === currency)
      .map(({ units }) => units!.number!.split(".")[1]?.length ?? 0)
      .filter((typed) => typed > 0);
    return places.length > 0
      ? number.toFixed(Math.min(...places), BigNumber.ROUND_HALF_EVEN)
      : number.toFixed();
  };
  return [...left]
    .filter(([, number]) => !number.isZero())
    .map(
      ([currency, number]) =>
        ({
          account,
          units: { number: rounded(number, currency), currency },
        }) as PostingJson,
    );
}

/**
 * `text` as the engine's parse hands it over, for tests that cannot boot the
 * engine: each posting on one line, each cost that takes a lot with that lot's
 * date. One with no date opens a lot, and is dated as booking does. A posting
 * with no amount, the last of its entry, gets what the others leave. An entry
 * narrated `refused` is one that booking refused. With `isPlaced` false, no
 * entry has its line, as in a parse that asks for no source details.
 */
export function bookedLedger(
  text: string,
  isPlaced = true,
  filename = "main.bean",
): { directives: DirectiveJson[] } {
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
    const blank = NO_AMOUNT.exec(line);
    if (blank) {
      const filled = filledIn(blank[1]!, postings);
      postings.push(...filled);
      places.at(-1)?.postingLines.push(...filled.map(() => index + 1));
      return;
    }
    const open = OPEN.exec(line);
    const header = HEADER.exec(line);
    const pad = PAD.exec(line);
    const balance = BALANCE.exec(line);
    const price = PRICE.exec(line);
    let directive: DirectiveJson;
    if (open) {
      const [, date, account, currencies, booking] = open;
      directive = {
        type: "open",
        date: date!,
        account: account!,
        currencies: currencies?.split(",") ?? [],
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
    } else if (pad) {
      const [, date, account, source_account] = pad;
      directive = {
        type: "pad",
        date,
        account,
        source_account,
      } as DirectiveJson;
    } else if (balance) {
      const [, date, account, number, tolerance, currency] = balance;
      directive = {
        type: "balance",
        date: date!,
        account: account!,
        amount: { number: number!, currency: currency! },
        ...(tolerance && { tolerance }),
      } as DirectiveJson;
    } else if (price) {
      const [, date, currency, number, quote] = price;
      directive = {
        type: "price",
        date: date!,
        currency: currency!,
        amount: { number: number!, currency: quote! },
      } as DirectiveJson;
    } else return;
    directives.push(directive);
    places.push({ filename, lineno: index + 1, postingLines: [] });
  });
  if (isPlaced) restoreDirectiveSourceLocations(directives, places);
  return { directives };
}
