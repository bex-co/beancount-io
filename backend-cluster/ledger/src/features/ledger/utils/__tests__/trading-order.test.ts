import type { LedgerEntryInput } from "@/foundation/ledger-api-types/ledger-entry-input";
import { inTradingOrder, tradesWithinADay } from "../trading-order";
import { bookedLedger } from "./booked-ledger";

// w31-routine/798: a broker lists the newest trade first, and Beancount books
// one day in the order of its lines. `scripts/trading-order.ts` books the same
// orders on the live engine, which cannot boot under jest.
const POSTING =
  /^(\S+)(?: (\S+) (\S+))?(?: \{(\S+) ([^\s,}]+)(?:, ([\d-]+))?(?:, "(\w+)")?\})?(?: (@@?) (\S+) (\S+))?$/;

const DAY = "2026-09-03";

/** An entry of one line: its name, then its postings, ` | ` between them. */
function entry(text: string, date = DAY): LedgerEntryInput {
  const [narration, ...postings] = text.split(" | ");
  return {
    type: "transaction",
    entry: {
      date,
      flag: "*",
      narration,
      postings: postings.map((line) => {
        const [, account, number, currency, ...rest] = POSTING.exec(line)!;
        const [cost, costIn, on, label, at, price, priceIn] = rest;
        return {
          account: account!,
          ...(number && { units: { number, currency: currency! } }),
          ...(cost && {
            cost: {
              number: cost,
              currency: costIn!,
              ...(on && { date: on }),
              ...(label && { label }),
            },
          }),
          ...(price && {
            [at === "@" ? "price" : "totalPrice"]: {
              number: price,
              currency: priceIn!,
            },
          }),
        };
      }),
    },
  };
}

const SELL =
  "sell | Assets:Broker -10 ACME {10 USD} @ 12 USD | Assets:Cash 120 USD | Income:Gains";
const BUY = "buy | Assets:Broker 10 ACME {10 USD} | Assets:Cash -100 USD";
const HELD = `2026-08-04 * "old"
  Assets:Broker 10 ACME {10 USD, 2026-08-04}`;

/** The names of `entries`, each its file's last, in the order to write them. */
async function written(
  entries: readonly (string | LedgerEntryInput)[],
  ledger = "",
  { files = [] as string[], source = "" } = {},
): Promise<string[]> {
  const inputs = entries.map((one) =>
    typeof one === "string" ? entry(one) : one,
  );
  const order = await inTradingOrder(
    inputs.map((input, index) => ({
      input,
      file: files[index] ?? "main.bean",
      startLine: 100 + index * 5,
    })),
    source,
    async () => bookedLedger(ledger),
  );
  const names = inputs.map(({ entry: item }) =>
    "narration" in item ? item.narration! : item.date,
  );
  return (order ?? names.map((_, index) => index)).map(
    (index) => names[index]!,
  );
}

describe("an entry that closes a lot a later one of its day opens", () => {
  it.each([
    ["a sale of all", [SELL, BUY]],
    [
      "a sale of a part",
      [
        "sell | Assets:Broker -5 ACME {10 USD} @ 12 USD | Assets:Cash 60 USD | Income:Gains",
        BUY,
      ],
    ],
    [
      "a sale at a total price, of a cost written another way",
      [
        "sell | Assets:Broker -10 ACME {10.00 USD} @@ 120 USD | Assets:Cash 120 USD | Income:Gains",
        BUY,
      ],
    ],
    [
      "a sale at a loss that no income takes",
      [
        "sell | Assets:Broker -10 ACME {10 USD} @ 9 USD | Assets:Cash 90 USD | Expenses:Losses",
        BUY,
      ],
    ],
    [
      "a sale with its gain typed and no price",
      [
        "sell | Assets:Broker -10 ACME {10 USD} | Assets:Cash 120 USD | Income:Gains -20 USD",
        BUY,
      ],
    ],
    [
      "a sale at cost, where no income says it is a short",
      [
        "sell | Assets:Broker -10 ACME {10 USD} @ 10 USD | Assets:Cash 100 USD",
        BUY,
      ],
    ],
    [
      "a sale of the lot that it dates",
      [
        `sell | Assets:Broker -10 ACME {10 USD, ${DAY}} @ 12 USD | Assets:Cash 120 USD | Income:Gains`,
        BUY,
      ],
    ],
  ])("goes below it: %s", async (_name, entries) => {
    expect(await written(entries)).toEqual(["buy", "sell"]);
  });

  it("waits for every purchase it needs, and for no other", async () => {
    const half = (name: string) =>
      `${name} | Assets:Broker 5 ACME {10 USD} | Assets:Cash -50 USD`;
    expect(await written([SELL, half("a"), half("b"), half("c")])).toEqual([
      "a",
      "b",
      "sell",
      "c",
    ]);
  });

  it("waits for what its postings take together", async () => {
    const twice =
      "sell | Assets:Broker -5 ACME {10 USD} @ 12 USD | Assets:Broker -5 ACME {10 USD} @ 13 USD | Assets:Cash 125 USD | Income:Gains";
    const half = (name: string) =>
      `${name} | Assets:Broker 5 ACME {10 USD} | Assets:Cash -50 USD`;
    expect(await written([twice, half("a"), half("b")])).toEqual([
      "a",
      "b",
      "sell",
    ]);
  });

  it("follows the transfer that fills its account", async () => {
    expect(
      await written([
        "sell | Assets:Other -5 ACME {10 USD} @ 12 USD | Assets:Cash 60 USD | Income:Gains",
        "move | Assets:Broker -5 ACME {10 USD} | Assets:Other 5 ACME {10 USD}",
        BUY,
      ]),
    ).toEqual(["buy", "move", "sell"]);
  });

  it("is sold from a vest of more units, though income pays for it", async () => {
    const sold = (units: number) =>
      `sell | Assets:Broker -${units} ACME {10 USD} @ 10 USD | Assets:Cash ${units * 10} USD`;
    const vest = "vest | Assets:Broker 10 ACME {10 USD} | Income:Salary";
    expect(await written([sold(3), vest])).toEqual(["vest", "sell"]);
    // As many as were sold may be a short that expired.
    expect(await written([sold(10), vest])).toEqual(["sell", "vest"]);
  });

  it("is a cover as well: a short listed newest first", async () => {
    expect(
      await written([
        "cover | Assets:Broker 1 PUT {150 USD} @ 40 USD | Assets:Cash -40 USD | Income:Gains",
        "open | Assets:Broker -1 PUT {150 USD} | Assets:Cash 150 USD",
      ]),
    ).toEqual(["open", "cover"]);
  });

  it("is known by the ledger's own name for income", async () => {
    const entries = [
      "cover | Assets:Broker 1 PUT {150 USD} @ 40 USD | Assets:Cash -40 USD | Ertrag:Gains",
      "open | Assets:Broker -1 PUT {150 USD} @ 149 USD | Assets:Cash 149 USD | Expenses:Fees",
    ];
    expect(await written(entries)).toEqual(["cover", "open"]);
    expect(
      await written(entries, "", { source: 'option "name_income" "Ertrag"\n' }),
    ).toEqual(["open", "cover"]);
  });

  it("trades places with the other trades of its day alone", async () => {
    const coffee = "coffee | Expenses:Food 5 USD | Assets:Cash";
    const open: LedgerEntryInput = {
      type: "note",
      entry: { date: DAY, account: "Assets:Broker", content: "a note" },
    };
    const before = entry(
      "before | Assets:Broker 1 ACME {9 USD} | Assets:Cash",
      "2026-09-02",
    );
    expect(await written([before, SELL, coffee, open, BUY, coffee])).toEqual([
      "before",
      "buy",
      "coffee",
      DAY,
      "sell",
      "coffee",
    ]);
  });
});

describe("the order sent stands", () => {
  it.each<[string, string[]]>([
    ["for a purchase and its sale", [BUY, SELL]],
    [
      "for a short sold and bought back",
      [
        "open | Assets:Broker -1 PUT {150 USD} | Assets:Cash 150 USD",
        "cover | Assets:Broker 1 PUT {150 USD} @ 40 USD | Assets:Cash -40 USD | Income:Gains",
      ],
    ],
    [
      "for a short bought back, then a purchase at its cost",
      [
        "open | Assets:Broker -1 ACME {10 USD} | Assets:Cash 10 USD",
        "cover | Assets:Broker 1 ACME {10 USD} @ 8 USD | Assets:Cash -8 USD | Income:Gains",
        "buy | Assets:Broker 1 ACME {10 USD} | Assets:Cash -10 USD",
      ],
    ],
    [
      "for a short that is assigned",
      [
        "open | Assets:Broker -1 PUT {150 USD} | Assets:Cash 150 USD",
        "assigned | Assets:Broker 1 PUT {150 USD} | Assets:Broker 100 ACME {98.50 USD} | Assets:Cash -10000 USD",
      ],
    ],
    [
      "for a short that expires",
      [
        "open | Assets:Broker -1 PUT {150 USD} @ 150 USD | Assets:Cash 150 USD",
        "expired | Assets:Broker 1 PUT {150 USD} | Income:Gains",
      ],
    ],
    [
      "for a short rolled from another",
      [
        "roll | Assets:Broker 1 PUT {90 USD} @ 40 USD | Assets:Broker -1 CALL {150 USD} | Assets:Cash 110 USD | Income:Gains",
        "expired | Assets:Broker 1 CALL {150 USD} | Income:Gains",
      ],
    ],
    [
      "for a sale and a purchase at another cost, or in another account",
      [
        SELL,
        "a | Assets:Broker 10 ACME {11 USD} | Assets:Cash -110 USD",
        "b | Assets:Broker 10 ACME {10 EUR} | Assets:Cash -100 EUR",
        "c | Assets:Other 10 ACME {10 USD} | Assets:Cash -100 USD",
        "d | Assets:Broker 10 OTHER {10 USD} | Assets:Cash -100 USD",
      ],
    ],
    [
      "for a sale that dates another lot",
      [
        "sell | Assets:Broker -10 ACME {10 USD, 2026-01-05} @ 12 USD | Assets:Cash 120 USD | Income:Gains",
        BUY,
      ],
    ],
    [
      "for a sale that labels another lot",
      [
        'sell | Assets:Broker -10 ACME {10 USD, "vest"} @ 12 USD | Assets:Cash 120 USD | Income:Gains',
        BUY,
      ],
    ],
    [
      "for an exchange that names no lot",
      [
        "a | Assets:Bank -10 EUR @ 1.10 USD | Assets:Cash 11 USD",
        "b | Assets:Bank 10 EUR @ 1.10 USD | Assets:Cash -11 USD",
      ],
    ],
  ])("%s", async (_name, entries) => {
    const names = entries.map((text) => text.split(" | ", 1)[0]);
    expect(await written(entries)).toEqual(names);
  });

  it("for a lot the account holds, sold and bought back", async () => {
    expect(await written([SELL, BUY], HELD)).toEqual(["sell", "buy"]);
  });

  it("but not for one that it holds too little of, or has sold", async () => {
    const few = HELD.replace("10 ACME", "9 ACME");
    expect(await written([SELL, BUY], few)).toEqual(["buy", "sell"]);
    const sold = `${HELD}
2026-08-05 * "gone"
  Assets:Broker -4 ACME {10 USD, 2026-08-04}
  Assets:Broker -6 ACME {10 USD, 2026-08-04}`;
    expect(await written([SELL, BUY], sold)).toEqual(["buy", "sell"]);
  });

  it("nor for one at another cost, or a sale the ledger refused", async () => {
    const other = HELD.replace("{10 USD", "{11 USD");
    expect(await written([SELL, BUY], other)).toEqual(["buy", "sell"]);
    const refused = HELD.replace('"old"', '"refused"');
    expect(await written([SELL, BUY], refused)).toEqual(["buy", "sell"]);
  });

  it("for a lot that an earlier day of the write bought", async () => {
    const before = entry(BUY.replace("buy", "before"), "2026-09-01");
    const after = entry(BUY.replace("buy", "after"), "2026-09-04");
    expect(await written([SELL, BUY, before])).toEqual([
      "sell",
      "buy",
      "before",
    ]);
    expect(await written([SELL, BUY, after])).toEqual(["buy", "sell", "after"]);
  });

  it("for a lot bought that day on a line above, not below", async () => {
    const at = (line: number) =>
      `${"\n".repeat(line - 1)}${DAY} * "same day"\n  Assets:Broker 10 ACME {10 USD, ${DAY}}`;
    expect(await written([SELL, BUY], at(50))).toEqual(["sell", "buy"]);
    expect(await written([SELL, BUY], at(400))).toEqual(["buy", "sell"]);
  });

  it("for entries of two files or of two days", async () => {
    expect(
      await written([SELL, BUY], "", { files: ["a.bean", "b.bean"] }),
    ).toEqual(["sell", "buy"]);
    expect(await written([SELL, entry(BUY, "2026-09-04")])).toEqual([
      "sell",
      "buy",
    ]);
  });

  it("where each entry needs the other", async () => {
    const swap = (name: string, gives: string, takes: string) =>
      `${name} | Assets:Broker -1 ${gives} {10 USD} @ 12 USD | Assets:Broker 1 ${takes} {10 USD} | Assets:Cash 2 USD | Income:Gains`;
    expect(
      await written([swap("a", "AAA", "BBB"), swap("b", "BBB", "AAA")]),
    ).toEqual(["a", "b"]);
  });
});

it("looks no further than the entries, unless a day trades a lot both ways", () => {
  const added = (...entries: string[]) =>
    entries.map((text) => ({
      input: entry(text),
      file: "main.bean",
      startLine: 1,
    }));
  expect(tradesWithinADay(added(SELL, BUY))).toBe(true);
  expect(tradesWithinADay(added(BUY, BUY))).toBe(false);
  expect(tradesWithinADay(added(SELL))).toBe(false);
});
