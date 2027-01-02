import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import BigNumber from "bignumber.js";
import {
  getDirectiveSourceLocation,
  inheritDirectiveSourceId,
  isUnbookedDirective,
  markGeneratedDirective,
} from "@/foundation/rustledger/plugins/provenance";
import { bookedLedger } from "./booked-ledger";

type Balance = Extract<DirectiveJson, { type: "balance" }>;
type Pad = Extract<DirectiveJson, { type: "pad" }>;

/** The order of a day: its opens, its balances, and then the rest. */
const placeInDay = ({ type }: DirectiveJson) =>
  type === "open" ? 0 : type === "balance" ? 1 : 2;

/**
 * {@link bookedLedger} with its entries by date, what each pad puts in after
 * it, and an error for each balance that fails, as the engine has them.
 */
export function paddedLedger(
  text: string,
  isPlaced = true,
): { directives: DirectiveJson[]; errors: BeancountError[] } {
  const lines = bookedLedger(text).directives.map(
    (entry) => getDirectiveSourceLocation(entry)!.lineno,
  );
  const { directives } = bookedLedger(text, isPlaced);
  const lineOf = new Map(directives.map((entry, at) => [entry, lines[at]!]));
  const entries = directives.toSorted(
    (a, b) => a.date.localeCompare(b.date) || placeInDay(a) - placeInDay(b),
  );
  const errors: BeancountError[] = [];
  const isOf = (balance: Balance) => (entry: DirectiveJson) =>
    entry.type === "balance" &&
    entry.account === balance.account &&
    entry.amount.currency === balance.amount.currency;
  for (const balance of entries.filter(({ type }) => type === "balance")) {
    const { account, amount, tolerance } = balance as Balance;
    const { number, currency } = amount;
    const above = entries.slice(0, entries.indexOf(balance));
    const held = BigNumber.sum(
      0,
      ...above
        .flatMap((entry) =>
          entry.type === "transaction" && !isUnbookedDirective(entry)
            ? entry.postings
            : [],
        )
        .filter(
          ({ account: name, units }) =>
            `${name}:`.startsWith(`${account}:`) &&
            units?.currency === currency,
        )
        .map(({ units }) => units!.number!),
    );
    const gap = new BigNumber(number).minus(held);
    const places = new BigNumber(number.split(".")[1]?.length ?? 0);
    const inferred = places.isZero() ? 0 : BigNumber(10).pow(places.negated());
    if (gap.abs().lte(tolerance ?? inferred)) continue;
    const at = above.findLastIndex(
      (entry) => entry.type === "pad" && entry.account === account,
    );
    if (at < 0 || above.slice(at).some(isOf(balance as Balance))) {
      const got = `got ${held.toFixed()} ${currency}`;
      errors.push({
        ...(tolerance
          ? {
              code: "E2002",
              message: `Balance exceeds explicit tolerance for ${account}: expected ${number} ${currency} ~ ${tolerance}, ${got}`,
            }
          : {
              code: "E2001",
              message: `Balance failed for ${account}: expected ${number} ${currency}, ${got}`,
            }),
        file: "main.bean",
        line: lineOf.get(balance)!,
        severity: "error",
      } as BeancountError);
      continue;
    }
    const pad = above[at] as Pad;
    const put = (name: string, units: BigNumber) => ({
      account: name,
      units: { number: units.toFixed(), currency },
    });
    const padding = {
      type: "transaction",
      date: pad.date,
      flag: "P",
      narration: "(Padding)",
      tags: [],
      links: [],
      postings: [put(account, gap), put(pad.source_account, gap.negated())],
    } as unknown as DirectiveJson;
    inheritDirectiveSourceId(pad, padding);
    markGeneratedDirective(padding);
    entries.splice(at + 1, 0, padding);
  }
  return { directives: entries, errors };
}
