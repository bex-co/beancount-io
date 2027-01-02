import { parseLedgerFiles } from "@/foundation/rustledger";
import { withUnnamedLots } from "../unnamed-lots";
import { bookedLedger } from "./booked-ledger";

// w31-routine/797: a posting with no cost beside the lots its account holds
// passes bean-check, and the sale it meant books no gain. The engine cannot
// boot under jest, so the parse is a stub; `scripts/unnamed-lots.ts` runs the
// same rule, and sends each correction back, on the live engine.
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

const parseMock = parseLedgerFiles as jest.Mock;

beforeEach(() => {
  parseMock.mockReset();
  parseMock.mockImplementation(async (files: Record<string, string>) =>
    bookedLedger(files["main.bean"]!),
  );
});

const HELD = `2026-01-01 open Assets:Broker
2026-08-03 * "buy"
  Assets:Broker 10 ACME {100 USD, 2026-08-03}
  Assets:Cash -1000 USD`;

const ledgerOf = (text: string) => ({
  files: { "main.bean": text },
  entryPoint: "main.bean",
});

/** The errors of `written` added to `held`, whose lines alone are judged. */
async function errorsOf(written: string, held = HELD, errors: string[] = []) {
  const text = `${held}\n${written}`;
  const found = await withUnnamedLots(
    errors.map((message) => ({ message })),
    ledgerOf(text),
    [
      {
        file: "main.bean",
        startLine: held.split("\n").length,
        lineCount: written.split("\n").length,
      },
    ],
  );
  return found.map(({ message }) => message);
}

const sale = (posting: string, ...others: string[]) =>
  [
    '2026-08-20 * "sell"',
    ...[posting, ...others].map((line) => `  ${line}`),
  ].join("\n");

describe("a posting that names no lot its account holds", () => {
  it("says what Beancount makes of a sale, and the posting to send", async () => {
    const text = `${HELD}\n${sale("Assets:Broker -5 ACME @ 120 USD", "Assets:Cash 600 USD")}`;
    expect(
      await withUnnamedLots([], ledgerOf(text), [
        { file: "main.bean", startLine: 4, lineCount: 1 },
      ]),
    ).toEqual([
      {
        code: "UNNAMED_LOT",
        severity: "error",
        source: { filename: "main.bean", lineno: 5 },
        message:
          "Assets:Broker -5 ACME @ 120 USD names no lot, and Assets:Broker holds ACME at cost. Beancount would book a short of 5 ACME beside its lots, which stay whole, and no gain. Give the posting the `cost` of the lot it takes and a price in USD, and book the gain to an income account, such as Income:Gains, as the one posting with no amount: `Assets:Broker -5 ACME {100 USD, 2026-08-03} @ 120 USD`",
      },
    ]);
  });

  it.each([
    [
      "a sale with no price, priced by the money it brings",
      sale(
        "Assets:Broker -5 ACME",
        "Assets:Cash 590 USD",
        "Expenses:Fees 10 USD",
        "Income:Gains 5 ACME",
        "Income:Gains -600 USD",
      ),
      [
        "book the gain to Income:Gains",
        "-5 ACME {100 USD, 2026-08-03} @ 120 USD`",
      ],
    ],
    [
      "a sale priced in another currency than the cost",
      sale("Assets:Broker -5 ACME @ 110 EUR", "Assets:Cash 550 EUR"),
      ["a price in USD", "-5 ACME {100 USD, 2026-08-03}`"],
    ],
    [
      "units that pay for others quoted in them",
      sale("Assets:Broker -1 ACME", "Assets:Broker 2 BETA @ 0.5 ACME"),
      ["price what it pays for in USD too"],
    ],
    [
      "a purchase at a price",
      sale("Assets:Broker 3 ACME @ 130 USD", "Assets:Cash -390 USD"),
      [
        "names a price and no cost",
        "Send the price as the posting's `cost`: `Assets:Broker 3 ACME {130 USD}`",
      ],
    ],
    [
      "a transfer",
      sale("Assets:Broker -3 ACME", "Assets:Other 3 ACME"),
      [
        "with no cost and no purchase date",
        "`Assets:Broker -3 ACME {100 USD, 2026-08-03}` and `Assets:Other 3 ACME {100 USD, 2026-08-03}`",
      ],
    ],
    [
      "a fee paid in the units",
      sale("Assets:Broker -1 ACME", "Expenses:Fees 1 ACME"),
      [
        "leave Expenses:Fees as the one posting with no amount",
        "`Assets:Broker -1 ACME {100 USD, 2026-08-03}`",
      ],
    ],
    [
      "a sale of more than is held",
      sale("Assets:Broker -15 ACME @ 120 USD", "Assets:Cash 1800 USD"),
      [
        "`Assets:Broker -10 ACME {100 USD, 2026-08-03} @ 120 USD`. No lot is left for 5 ACME",
      ],
    ],
  ])("refuses %s", async (_name, written, says) => {
    const [message, ...more] = await errorsOf(written);
    expect(more).toEqual([]);
    for (const part of says) expect(message).toContain(part);
  });

  it("refuses a short's cover the same way", async () => {
    const [message] = await errorsOf(
      sale("Assets:Broker 5 ACME @ 90 USD", "Assets:Cash -450 USD"),
      HELD.replace(" 10 ACME", " -10 ACME").replace("-1000", "1000"),
    );
    expect(message).toContain("is short of ACME at cost");
    expect(message).toContain(
      "`Assets:Broker 5 ACME {100 USD, 2026-08-03} @ 90 USD`",
    );
  });

  it.each([
    [
      "a currency exchange",
      sale("Assets:Broker -10 EUR @ 1.1 USD", "Assets:Cash 11 USD"),
    ],
    [
      "an account with no lot of the commodity",
      sale("Assets:Other -5 ACME @ 120 USD", "Assets:Cash 600 USD"),
    ],
    [
      "a sale that names its lot",
      sale(
        "Assets:Broker -5 ACME {100 USD, 2026-08-03} @ 120 USD",
        "Assets:Cash 600 USD",
        "Income:Gains -100 USD",
      ),
    ],
    [
      "units taken in with no price",
      sale("Assets:Broker 3 ACME", "Equity:Grants -3 ACME"),
    ],
  ])("leaves %s alone", async (_name, written) => {
    expect(await errorsOf(written)).toEqual([]);
  });

  it("leaves an account booked NONE alone, by its open or the option", async () => {
    const written = sale(
      "Assets:Broker -5 ACME @ 120 USD",
      "Assets:Cash 600 USD",
    );
    expect(
      await errorsOf(
        written,
        HELD.replace("open Assets:Broker", 'open Assets:Broker "NONE"'),
      ),
    ).toEqual([]);
    expect(
      await errorsOf(written, `option "booking_method" "NONE"\n${HELD}`),
    ).toEqual([]);
  });

  it("leaves a sale alone that the units with no cost cover, all of it", async () => {
    const held = `${HELD}\n2026-08-04 * "grant"\n  Assets:Broker 6 ACME\n  Equity:Grants -6 ACME`;
    const two = (units: string) =>
      sale(
        `Assets:Broker ${units} ACME @ 120 USD`,
        `Assets:Broker ${units} ACME @ 120 USD`,
        "Assets:Cash 600 USD",
      );
    expect(await errorsOf(two("-3"), held)).toEqual([]);
    expect(await errorsOf(two("-4"), held)).toHaveLength(2);
  });

  it("leaves an expense in a currency alone, which buys none of it", async () => {
    const held = `${HELD}\n2026-08-04 * "fee"\n  Assets:Broker -1 ACME {100 USD, 2026-08-03}\n  Expenses:Fees 1 ACME {100 USD, 2026-08-03}`;
    expect(
      await errorsOf(
        sale("Expenses:Fees 2 ACME @ 120 USD", "Assets:Cash -240 USD"),
        held,
      ),
    ).toEqual([]);
  });

  it("judges only the entries written", async () => {
    const old = sale("Assets:Broker -5 ACME @ 120 USD", "Assets:Cash 600 USD");
    expect(
      await errorsOf(
        sale("Assets:Cash -5 USD", "Expenses:Food 5 USD"),
        `${HELD}\n${old}`,
      ),
    ).toEqual([]);
  });

  it.each([
    ["FIFO", ["-4 ACME {100 USD, 2026-08-03}", "-2 ACME {90 USD, 2026-08-04}"]],
    ["LIFO", ["-4 ACME {110 USD, 2026-08-05}", "-2 ACME {90 USD, 2026-08-04}"]],
    [
      "HIFO",
      ["-4 ACME {110 USD, 2026-08-05}", "-2 ACME {100 USD, 2026-08-03}"],
    ],
  ])(
    "takes the lots as %s does, and the next sale what is left",
    async (method, [first, rest]) => {
      const held = [
        `2026-01-01 open Assets:Broker "${method}"`,
        ...[
          "100 USD, 2026-08-03",
          "90 USD, 2026-08-04",
          "110 USD, 2026-08-05",
        ].map((lot) => `2026-08-05 * "buy"\n  Assets:Broker 4 ACME {${lot}}`),
      ].join("\n");
      const one = sale(
        "Assets:Broker -6 ACME @ 120 USD",
        "Assets:Cash 720 USD",
      );
      const [message, next, ...more] = await errorsOf(`${one}\n${one}`, held);
      expect(more).toEqual([]);
      expect(message).toContain(
        `\`Assets:Broker ${first} @ 120 USD\` and \`Assets:Broker ${rest} @ 120 USD\``,
      );
      // The reason is not said twice: an import can hold hundreds of sales.
      expect(next).toMatch(
        /^Assets:Broker -6 ACME @ 120 USD names no lot either: /,
      );
      expect(next).not.toContain(first);
    },
  );

  it("says when earlier sales of the write leave no lot", async () => {
    const one = sale(
      "Assets:Broker -10 ACME @ 120 USD",
      "Assets:Cash 1200 USD",
    );
    expect((await errorsOf(`${one}\n${one}`))[1]).toBe(
      "Assets:Broker -10 ACME @ 120 USD names no lot either. No lot is left for 10 ACME, so check the number, or record the purchase that is missing first",
    );
  });

  it("is an error an entry already had when an edit keeps the posting", async () => {
    const before = `${HELD}\n${sale("Assets:Broker -5 ACME @ 120 USD", "Assets:Cash 600 USD")}`;
    const lines = [{ file: "main.bean", startLine: 4, lineCount: 3 }];
    const edited = (from: string, to: string) =>
      withUnnamedLots([], ledgerOf(before.replace(from, to)), lines, {
        ledger: ledgerOf(before),
        lines,
      });
    expect(await edited('"sell"', '"sold"')).toEqual([]);
    expect(await edited("-5 ACME", "-6 ACME")).toHaveLength(1);
  });

  describe("an entry that finds no lot", () => {
    const NO_LOT =
      'No matching lot for ACME in Assets:Broker (2026-09-01, "refused")';
    const NEXT =
      '2026-09-01 * "refused"\n  Assets:Broker 3 ACME {130 USD}\n  Assets:Cash -390 USD';

    it("names the sale that is the reason, and what it should have been", async () => {
      const sold = sale(
        "Assets:Broker -5 ACME @ 120 USD",
        "Assets:Cash 600 USD",
      );
      expect(await errorsOf(NEXT, `${HELD}\n${sold}`, [NO_LOT])).toEqual([
        'No matching lot for ACME in Assets:Broker: the account is short 5 ACME with no cost since the entry of 2026-08-20 "sell", whose posting `Assets:Broker -5 ACME @ 120 USD` names no lot. Correct that entry first: `Assets:Broker -5 ACME {100 USD, 2026-08-03} @ 120 USD` (2026-09-01, "refused")',
      ]);
    });

    it("says that a sale goes below that day's purchase", async () => {
      const [message] = await errorsOf(
        `2026-09-01 * "sell"\n  Assets:Broker -3 BETA @ 12 USD\n${NEXT.replaceAll("ACME", "BETA")}`,
        HELD,
        [NO_LOT.replace("ACME", "BETA")],
      );
      expect(message).toContain("A sale goes below the purchase it sells");
    });

    it("keeps the engine's words when a cost names none of the lots", async () => {
      const wrong = NEXT.replace("3 ACME {130 USD}", "-3 ACME {130 USD}");
      expect(await errorsOf(wrong, HELD, [NO_LOT])).toEqual([NO_LOT]);
    });
  });

  it("parses again only for a ledger that has such a posting", async () => {
    await errorsOf(sale("Assets:Cash -5 USD", "Expenses:Food 5 USD"));
    expect(parseMock).toHaveBeenCalledTimes(1);
    parseMock.mockClear();
    await errorsOf(sale("Assets:Cash -5 USD", "Expenses:Food 5 USD"), "");
    expect(parseMock).not.toHaveBeenCalled();
  });
});
