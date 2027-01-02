import { parseLedgerFiles } from "@/foundation/rustledger";
import { markGeneratedDirective } from "@/foundation/rustledger/plugins/provenance";
import { withAddedEntryErrors, withEntryErrors } from "../entry-errors";
import { bookedLedger } from "./booked-ledger";

// w31-routine/810: Beancount balances a posting by its weight and books its
// units, so a price in its own currency takes more from the card than it adds
// to the expense, and bean-check calls that valid. The engine cannot boot under
// jest, so the parse is a stub; `scripts/self-prices.ts` runs the same rule on
// the live engine, and does what each message says.
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

beforeEach(() => {
  (parseLedgerFiles as jest.Mock)
    .mockReset()
    .mockImplementation(
      async (
        files: Record<string, string>,
        _entryPoint: string,
        { includeSourceDetails }: { includeSourceDetails?: boolean },
      ) => bookedLedger(files["main.bean"]!, includeSourceDetails === true),
    );
});

const HOTEL = "Expenses:Food 100.00 USD @ 1.08 USD";
const CARD = "Liabilities:Visa";
const PAID = `${CARD} -108.00 USD`;
const entry = (postings: readonly string[], name = "hotel") =>
  [`2026-08-20 * "${name}"`, ...postings.map((line) => `  ${line}`)].join("\n");

const ledgerOf = (text: string) => ({
  files: { "main.bean": text },
  entryPoint: "main.bean",
});
const linesOf = (above: string, text: string) => [
  {
    file: "main.bean",
    startLine: above.split("\n").length,
    lineCount: text.split("\n").length,
  },
];

const HELD = `2024-01-01 open Assets:Bank
2024-01-01 open Expenses:Food USD
2024-03-01 * "buy"
  Assets:Broker 10 ACME {100.33 USD}
  Equity:Opening
`;
/** The errors of `written` added to `held`, whose lines alone are judged. */
const errorsOf = (written: string, held = HELD) =>
  withAddedEntryErrors(
    [],
    ledgerOf(`${held}\n${written}`),
    linesOf(held, written),
    ledgerOf(held),
  );
const messagesOf = async (written: string, held?: string) =>
  (await errorsOf(written, held)).map(({ message }) => message);
/** The postings that a message gives to send. */
const formsOf = (message: string) =>
  [...message.matchAll(/`([A-Z][^`]*)`/gu)].map(([, form]) => form);

describe("a posting priced in its own currency", () => {
  it("is refused with the amount to send, and the currencies of its account", async () => {
    expect(await errorsOf(entry([HOTEL, PAID]))).toEqual([
      {
        code: "SELF_PRICED",
        severity: "error",
        source: {
          filename: "main.bean",
          lineno: HELD.split("\n").length + 2,
        },
        message:
          "Expenses:Food 100.00 USD @ 1.08 USD is priced in its own currency, so Beancount would balance it as 108.00 USD but book 100.00 USD to the account, and the books would no longer sum to zero. In USD, send it with no price: `Expenses:Food 108.00 USD`. If 100.00 or the price is in another currency, name that one. Expenses:Food is opened for USD only, so add any other currency to its `open` of 2024-01-01 first",
      },
    ]);
  });

  it.each<[string, postings: string[], forms: string[]]>([
    [
      "the weight or the units, where a posting is left open",
      [HOTEL, CARD],
      ["Expenses:Food 108.00 USD", "Expenses:Food 100.00 USD"],
    ],
    [
      "the units, where the card was charged those",
      [HOTEL, `${CARD} -100.00 USD`],
      ["Expenses:Food 100.00 USD"],
    ],
    [
      "both, where the card was charged neither",
      [HOTEL, `${CARD} -90.00 USD`],
      ["Expenses:Food 108.00 USD", "Expenses:Food 100.00 USD"],
    ],
    [
      "the weight to the cent",
      ["Expenses:Food 81.23 USD @ 1.0937 USD", `${CARD} -88.84 USD`],
      ["Expenses:Food 88.84 USD"],
    ],
    [
      "what the card was charged, where that is a cent off",
      ["Expenses:Food 81.23 USD @ 1.0937 USD", `${CARD} -88.85 USD`],
      ["Expenses:Food 88.85 USD"],
    ],
    [
      "more decimals, where the card has them",
      ["Expenses:Food 81.23 USD @ 1.0937 USD", `${CARD} -88.845 USD`],
      ["Expenses:Food 88.845 USD"],
    ],
    [
      "the weight beside an exchange",
      ["Expenses:Trip 80.00 EUR @ 1.0937 USD", HOTEL, `${CARD} -195.50 USD`],
      ["Expenses:Food 108.00 USD"],
    ],
    [
      "cents, beside a quotient of 28 digits",
      [
        HOTEL,
        "Expenses:Tips 3.333333333333333333333333333 USD",
        `${CARD} -111.33 USD`,
      ],
      ["Expenses:Food 108.00 USD"],
    ],
    [
      "yen with no decimals",
      ["Expenses:Trip 1000 JPY @ 1.0855 JPY", CARD],
      ["Expenses:Trip 1086 JPY", "Expenses:Trip 1000 JPY"],
    ],
    [
      "coins that the others bear out",
      ["Assets:Coins 0.5 BTC @ 1.01 BTC", "Assets:Cash -0.505 BTC"],
      ["Assets:Coins 0.505 BTC"],
    ],
    [
      "coins to eight decimals",
      [
        "Assets:Coins 0.12345678 BTC @ 1.0001 BTC",
        "Assets:Cash -0.12346913 BTC",
      ],
      ["Assets:Coins 0.12346913 BTC"],
    ],
    [
      "the units at a price of one",
      ["Assets:Coins 0.5 BTC @ 1 BTC", "Assets:Cash"],
      ["Assets:Coins 0.5 BTC"],
    ],
    [
      "the units with their cents",
      ["Expenses:Food 49.7 USD @ 1 USD", "Expenses:Tips 3.25 USD", CARD],
      ["Expenses:Food 49.70 USD"],
    ],
    [
      "the units at a price of nothing",
      ["Expenses:Food 100.00 USD @ 0 USD", CARD],
      ["Expenses:Food 100.00 USD"],
    ],
  ])("is given %s", async (_, postings, forms) => {
    const [message, ...more] = await messagesOf(entry(postings));
    expect(more).toEqual([]);
    expect(formsOf(message!)).toEqual(forms);
  });

  it("is told of a price of one that it changes no amount", async () => {
    const [message] = await messagesOf(
      entry(["Expenses:Trip 100.00 USD @ 1 USD", CARD]),
    );
    expect(message).toBe(
      "Expenses:Trip 100.00 USD @ 1 USD is priced in its own currency, which changes no amount, but values USD in USD. In USD, send it with no price: `Expenses:Trip 100.00 USD`. If 100.00 or the price is in another currency, name that one",
    );
  });

  it("is found at a cost, and is no lot", async () => {
    const errors = await errorsOf(
      entry(["Assets:Bank -100.00 USD {1.08 USD, 2024-02-01}", CARD]),
    );
    expect(errors.map(({ code }) => code)).toEqual(["SELF_PRICED"]);
    expect(errors[0]!.message).toMatch(
      /^Assets:Bank -100\.00 USD \{1\.08 USD, 2024-02-01\} is held at a cost in its own .* with no cost: `Assets:Bank -108\.00 USD`, or `Assets:Bank -100\.00 USD` if the cost is a slip\. If -100\.00 or the cost is in another currency, name that one$/,
    );
  });

  it("is told to drop both a cost and a price", async () => {
    const both = "Assets:Bank 100.00 USD {1.08 USD} @ 1.10 USD";
    expect(await messagesOf(entry([both, PAID]))).toEqual([
      expect.stringContaining(
        "with no cost and no price: `Assets:Bank 108.00 USD`",
      ),
    ]);
  });

  it("is told its price's currency, where it is no money", async () => {
    const [message, ...more] = await messagesOf(
      entry(["Assets:Other 5 NEW @ 120 NEW", CARD]),
    );
    expect(more).toEqual([]);
    expect(message).toMatch(
      /Name the currency that the price is in, in place of NEW$/,
    );
  });

  it("takes what the others of its entry leave of a cent", async () => {
    const night = "Expenses:Food 10.00 USD @ 1.0944 USD";
    const [first, ...more] = await messagesOf(
      entry([night, night, night, `${CARD} -32.83 USD`]),
    );
    expect(formsOf(first!)).toEqual(["Expenses:Food 10.94 USD"]);
    expect(more).toEqual(
      ["10.94", "10.95"].map(
        (amount) =>
          `${night} is priced in its own currency too: send \`Expenses:Food ${amount} USD\`, or name the other currency`,
      ),
    );
  });

  it("is found from the first line of its entry, as appended text gives it", async () => {
    const hotel = entry([HOTEL, PAID]);
    const tea = entry(["Expenses:Food 3.00 USD", CARD], "tea");
    const ledger = ledgerOf(`${HELD}\n${hotel}\n${tea}`);
    const startLine = HELD.split("\n").length;
    const from = (line: number) =>
      withEntryErrors([], ledger, [
        { file: "main.bean", startLine: line, lineCount: 1 },
      ]);
    expect(await from(startLine)).toHaveLength(1);
    expect(await from(startLine + hotel.split("\n").length)).toEqual([]);
  });

  it("is found where booking refused its entry", async () => {
    const errors = await errorsOf(entry([HOTEL, PAID], "refused"));
    expect(errors.map(({ code }) => code)).toEqual(["SELF_PRICED"]);
  });

  it("is not looked for among the lots that its entry gives up", async () => {
    const sale = [
      "Assets:Broker -1 ACME {100.33 USD, 2024-03-01} @ 120.00 USD",
      "Assets:Bank 120.00 USD",
      "Income:Gains -19.67 USD",
      "Assets:Bank -5.00 USD {1.08 USD, 2024-02-01}",
      "Expenses:Fees 5.40 USD",
    ];
    const codes = (await errorsOf(entry(sale))).map(({ code }) => code);
    expect(codes).toEqual(["SELF_PRICED"]);
  });

  it("is not looked for in an entry that a plugin made", async () => {
    const parse = (parseLedgerFiles as jest.Mock).getMockImplementation()!;
    (parseLedgerFiles as jest.Mock).mockImplementation(async (...args) => {
      const parsed = await parse(...args);
      markGeneratedDirective(parsed.directives.at(-1));
      return parsed;
    });
    expect(await errorsOf(entry([HOTEL, PAID]))).toEqual([]);
  });

  it("is judged for its rounding once its amount is right", async () => {
    const codesOf = async (hotel: string) =>
      (await errorsOf(entry([hotel, "Expenses:Tips 2.5 USD", CARD]))).map(
        ({ code }) => code,
      );
    expect(await codesOf("Expenses:Food 100.25 USD @ 1.08 USD")).toEqual([
      "SELF_PRICED",
    ]);
    expect(await codesOf("Expenses:Food 108.27 USD")).toEqual([
      "ROUNDED_AMOUNT",
    ]);
  });

  it("is told its price with its lot, where it is a sale that names none", async () => {
    const sale = "Assets:Broker -5 ACME @ 120 ACME";
    const errors = await errorsOf(entry([HOTEL, sale, CARD]));
    expect(errors.map(({ code, source }) => [code, source?.lineno])).toEqual([
      ["SELF_PRICED", HELD.split("\n").length + 2],
      ["UNNAMED_LOT", HELD.split("\n").length + 3],
    ]);
  });
});

describe("a write is left alone", () => {
  it.each<[string, string[]]>([
    ["with an exchange", ["Expenses:Trip 100.00 EUR @ 1.08 USD", PAID]],
    ["with a purchase", ["Assets:Broker 5 ACME {100 USD}", "Assets:Bank"]],
    [
      "with a sale",
      [
        "Assets:Broker -5 ACME {100.33 USD, 2024-03-01} @ 120.00 USD",
        "Assets:Bank 600.00 USD",
        "Income:Gains -98.35 USD",
      ],
    ],
    [
      "with dollars at a cost in euros",
      ["Assets:Other 100 USD {0.92 EUR}", "Assets:Cash -92 EUR"],
    ],
    [
      "with a negative price, which stock refuses",
      ["Assets:Bank 100.00 USD @ -1.08 USD", CARD],
    ],
  ])("%s", async (_, postings) => {
    expect(await errorsOf(entry(postings))).toEqual([]);
  });

  it("where the ledger had such a posting already", async () => {
    const held = `${HELD}\n${entry([HOTEL, PAID])}`;
    const trip = entry(["Expenses:Trip 9.00 EUR @ 1.08 USD", CARD], "trip");
    expect(await errorsOf(trip, held)).toEqual([]);
  });

  it("where its account has dollars at a cost in dollars", async () => {
    const slip = entry(["Assets:Bank 100.00 USD {1.08 USD}", CARD]);
    const held = `${HELD}\n${slip.replace("2026-08-20", "2026-08-19")}`;
    const lunch = ["Expenses:Food 50.00 USD", "Assets:Bank -50.00 USD"];
    expect(await errorsOf(entry(lunch), held)).toEqual([]);
  });

  it("with no parse that places each entry, where none of its day is off", async () => {
    await errorsOf(
      entry(["Expenses:Trip 9.00 EUR @ 1.08 USD", PAID]),
      `2024-01-01 open Assets:Bank\n${entry([HOTEL, PAID]).replace("2026-08-20", "2026-08-19")}`,
    );
    const placed = (parseLedgerFiles as jest.Mock).mock.calls.filter(
      ([, , options]) => options.includeSourceDetails,
    );
    expect(placed).toEqual([]);
  });
});

describe("an edit of an entry", () => {
  const edited = (was: string, now: string) =>
    withEntryErrors([], ledgerOf(`${HELD}\n${now}`), linesOf(HELD, now), {
      ledger: ledgerOf(`${HELD}\n${was}`),
      lines: linesOf(HELD, was),
    });
  const SLIP = entry([HOTEL, PAID]);

  it("is refused where it brings the price, and taken where it drops it", async () => {
    const plain = entry(["Expenses:Food 108.00 USD", PAID]);
    expect(await edited(plain, SLIP)).toHaveLength(1);
    expect(await edited(SLIP, plain)).toEqual([]);
  });

  it.each([
    ["its narration", '"hotel"', '"hotel in Porto"'],
    ["its date", "2026-08-20", "2026-08-21"],
    ["its account", "Expenses:Food", "Expenses:Trip"],
    ["the account of the card", CARD, "Liabilities:Amex"],
  ])("is taken where the entry had it, and %s changes", async (_, was, now) => {
    expect(await edited(SLIP, SLIP.replace(was, now))).toEqual([]);
  });

  it("is refused where the entry had another", async () => {
    const more = SLIP.replace("1.08", "1.09");
    expect(await edited(SLIP, more)).toHaveLength(1);
    const two = SLIP.replace(HOTEL, `${HOTEL}\n  ${HOTEL}`);
    expect(await edited(SLIP, two)).toHaveLength(1);
  });
});
