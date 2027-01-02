/**
 * The order of a day's trades (w31-routine/798) on the live engine, by the
 * path `POST /entries/{owner}/{repo}/bulk` takes: the entries' text, where it
 * is added, the order the service picks and the check of what it would write.
 *
 * Beancount takes a sale above its purchase for a short, which the purchase
 * covers, and calls both valid, so an order is judged by what it books: every
 * order that a day's trades can be sent in has to book the sales that the
 * order they happened in does, in an account of each booking method.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { appendBlocks } from "@/features/ledger/utils/line-ending";
import type { LedgerEntryInput } from "@/foundation/ledger-api-types/ledger-entry-input";
import {
  bookedCostPerUnit,
  entryInputToText,
  parseLedgerFiles,
} from "@/foundation/rustledger";
import { fileMapRepoFactory } from "./single-file-repo";

const DAY = "2026-09-03";
const amount = (text: string) => {
  const [number, currency] = text.split(" ");
  return { number: number!, currency: currency! };
};

type Leg = [account: string, units?: string, cost?: string, price?: string];

const entry = (narration: string, ...legs: Leg[]): LedgerEntryInput => ({
  type: "transaction",
  entry: {
    date: DAY,
    flag: "*",
    narration,
    postings: legs.map(([account, units, cost, price]) => ({
      account,
      ...(units && { units: amount(units) }),
      ...(cost && { cost: amount(cost) }),
      ...(price && { price: amount(price) }),
    })),
  },
});
/** A trade for cash; with a price, one that books its gain. */
const trade = (name: string, units: string, cost: string, price?: string) => {
  const rate = amount(price ?? cost);
  const cash = -Number(amount(units).number) * Number(rate.number);
  const gains: Leg[] = price ? [["Income:Gains"]] : [];
  return entry(
    name,
    ["Assets:Broker", units, cost, price],
    ["Assets:Cash", `${cash} ${rate.currency}`],
    ...gains,
  );
};

const head = (method: string) => `2026-01-01 open Assets:Broker "${method}"
2026-01-01 open Assets:Other "${method}"
2026-01-01 open Assets:Cash
2026-01-01 open Income:Gains
`;

/** Every order of `items`. */
const ordersOf = <T>(items: readonly T[]): T[][] =>
  items.length < 2
    ? [[...items]]
    : items.flatMap((item, at) =>
        ordersOf(items.filter((_, index) => index !== at)).map((rest) => [
          item,
          ...rest,
        ]),
      );

const b64 = (text: string) => Buffer.from(text).toString("base64");

/** What adding `entries` to `files` writes: their names, errors and sales. */
async function added(
  files: Record<string, string>,
  entries: readonly LedgerEntryInput[],
) {
  const data = new LedgerDataService(
    fileMapRepoFactory(files) as never,
    {} as never,
  );
  const ledger = { ledgerId: "synthetic/trading-order", userId: undefined };
  const main = files["main.bean"]!;
  const texts = entries.map((one) => entryInputToText(one, 61, 2));
  const { blocks } = appendBlocks(main, texts);
  const order =
    (await data.tradingOrder({
      ...ledger,
      overlays: [{ path: "main.bean", content: b64(main) }],
      added: entries.map((input, index) => ({
        input,
        file: "main.bean",
        startLine: blocks[index]!.startLine,
      })),
    })) ?? entries.map((_, index) => index);
  const { text } = appendBlocks(
    main,
    order.map((index) => texts[index]!),
  );
  const errors = await data.checkProjectedErrors({
    ...ledger,
    overlays: [{ path: "main.bean", content: b64(text) }],
  });
  // A sale is a posting at a price that takes from what its lot has.
  const held = new Map<string, number>();
  const sales: string[] = [];
  const { directives } = await parseLedgerFiles(
    { ...files, "main.bean": text },
    "main.bean",
  );
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    for (const posting of directive.postings) {
      const cost = bookedCostPerUnit(posting);
      if (!cost) continue;
      const { account, units, price } = posting;
      const lot = `${account} ${units!.currency} {${cost.number.toFixed()}}`;
      const had = held.get(lot) ?? 0;
      const moved = Number(units!.number);
      held.set(lot, had + moved);
      if (price && had * moved < 0) {
        sales.push(`${lot} ${moved} @ ${Number(price.number)}`);
      }
    }
  }
  const names = order.map((index) => {
    const one = entries[index]!;
    return one.type === "transaction" ? one.entry.narration : one.type;
  });
  return {
    names,
    errors: errors.map(({ message }) => message),
    sales: sales.sort(),
    held: [...held].filter(([, units]) => units !== 0).sort(),
  };
}

const BUY = trade("buy", "10 ACME", "10 USD");
const SELL = trade("sell", "-10 ACME", "10 USD", "12 USD");
/** The days, each in the order it happened in. */
const DAYS: Record<string, LedgerEntryInput[]> = {
  "a purchase and its sale": [BUY, SELL],
  "two purchases, sold in parts": [
    BUY,
    trade("sell half", "-5 ACME", "10 USD", "12 USD"),
    trade("buy more", "5 ACME", "11 USD"),
    trade("sell the rest", "-5 ACME", "10 USD", "13 USD"),
    trade("sell more", "-3 ACME", "11 USD", "13 USD"),
  ],
  "shares moved, then sold": [
    BUY,
    entry(
      "move",
      ["Assets:Broker", "-6 ACME", "10 USD"],
      ["Assets:Other", "6 ACME", "10 USD"],
    ),
    entry(
      "sell there",
      ["Assets:Other", "-6 ACME", "10 USD", "12 USD"],
      ["Assets:Cash", "72 USD"],
      ["Income:Gains"],
    ),
    trade("sell here", "-4 ACME", "10 USD", "9 USD"),
  ],
  "a short and its covers": [
    trade("open", "-2 PUT", "150 USD"),
    trade("cover one", "1 PUT", "150 USD", "40 USD"),
    trade("cover the other", "1 PUT", "150 USD", "160 USD"),
  ],
};

export async function verifyTradingOrder(): Promise<void> {
  for (const method of ["STRICT", "FIFO", "LIFO", "HIFO"]) {
    const main = head(method);
    for (const [name, day] of Object.entries(DAYS)) {
      const happened = await added({ "main.bean": main }, day);
      const where = `${method}, ${name}`;
      deepStrictEqual(happened.errors, [], where);
      deepStrictEqual(
        happened.names,
        day.map((one) => one.type === "transaction" && one.entry.narration),
        `${where}: the order it happened in stands`,
      );
      for (const sent of ordersOf(day)) {
        const { names, ...booked } = await added({ "main.bean": main }, sent);
        const { names: _, ...expected } = happened;
        deepStrictEqual(booked, expected, `${where}: ${names.join(", ")}`);
      }
    }

    // A lot that the account holds is sold before it is bought back.
    const old = `${main}\n2026-08-04 * "old"\n  Assets:Broker  10 ACME {10 USD}\n  Assets:Cash\n`;
    const rebuy = await added({ "main.bean": old }, [SELL, BUY]);
    deepStrictEqual(rebuy.names, ["sell", "buy"], method);
    deepStrictEqual(rebuy.errors, [], method);

    // One held at another cost is not the one that the sale names.
    const other = old.replace("{10 USD}", "{9 USD}");
    const beside = await added({ "main.bean": other }, [SELL, BUY]);
    deepStrictEqual(beside.names, ["buy", "sell"], method);
    deepStrictEqual(beside.errors, [], method);

    // Another file's purchase of the day books by its line.
    for (const [lines, names] of [
      [0, ["sell", "buy"]],
      [90, ["buy", "sell"]],
    ] as const) {
      const files = {
        "main.bean": `include "other.bean"\n${main}`,
        "other.bean": `${"\n".repeat(lines)}${DAY} * "there"\n  Assets:Broker  10 ACME {10 USD}\n  Assets:Cash\n`,
      };
      const split = await added(files, [SELL, BUY]);
      deepStrictEqual(split.names, names, `${method}, line ${lines}`);
      deepStrictEqual(split.errors, [], `${method}, line ${lines}`);
    }
  }
  console.log("✓ a day's trades are written in an order that books them (w31-routine/798)");
}
