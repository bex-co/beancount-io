import { parseLedgerFiles } from "@/foundation/rustledger";
import { withAddedEntryErrors, withEntryErrors } from "../entry-errors";
import { bookedLedger } from "./booked-ledger";

// w31-routine/809: a posting with no amount is rounded to the decimals of the
// amount that has the fewest, and bean-check calls the cents it loses valid.
// The engine cannot boot under jest, so the parse is a stub;
// `scripts/rounded-amounts.ts` runs the same rule on the live engine, and does
// what each message says.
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

const FOOD = "Expenses:Food 12.34 USD";
const TIP = "Expenses:Tips 2.5 USD";
const CARD = "Liabilities:Visa";
const BANK = "Assets:Bank";
const entry = (postings: readonly string[], name = "dinner") =>
  [`2026-08-20 * "${name}"`, ...postings.map((line) => `  ${line}`)].join("\n");
const DINNER = entry([FOOD, TIP, CARD]);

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

const HELD = `2024-01-01 open ${BANK}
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

describe("a posting with no amount that is rounded cents off", () => {
  it("is refused with the exact amount, and both ways to send it", async () => {
    expect(await errorsOf(DINNER)).toEqual([
      {
        code: "ROUNDED_AMOUNT",
        severity: "error",
        source: {
          filename: "main.bean",
          lineno: HELD.split("\n").length + 4,
        },
        message:
          "Liabilities:Visa states no amount, and Beancount would book -14.8 USD to it, not the -14.84 USD that the other postings leave, because 2.5 USD is written with 1 decimal. Write amounts in USD with at least 2 decimals, as `2.50 USD`, or give the posting its amount: `Liabilities:Visa -14.84 USD`",
      },
    ]);
  });

  it.each<[string, string[], booked: string, exact: string, coarse: string]>([
    [
      "a receipt",
      ["3.99", "4", "1.29", "2.5"].map((n) => `Expenses:Food ${n} USD`),
      "-11.8 USD",
      "-11.78 USD",
      "2.5 USD",
    ],
    [
      "a payslip",
      ["Income:Pay -4350.75 USD", "Expenses:Tax 870.5 USD", FOOD],
      "3467.9 USD",
      "3467.91 USD",
      "870.5 USD",
    ],
    [
      "a rate, to the cent",
      ["Expenses:Food 81.23 EUR @ 1.0937 USD", TIP],
      "-91.3 USD",
      "-91.34 USD",
      "2.5 USD",
    ],
    [
      "a cost whose product alone has cents",
      ["Assets:Broker 3.25 NEW {64.3 USD}", TIP],
      "-211.5 USD",
      "-211.48 USD",
      "2.5 USD",
    ],
    [
      "nothing booked at all",
      [FOOD, `${CARD} -12.3 USD`],
      "0 USD",
      "-0.04 USD",
      "-12.3 USD",
    ],
    [
      "more decimals than cents",
      ["Expenses:Food 12.345 USD", TIP],
      "-14.8 USD",
      "-14.845 USD",
      "2.5 USD",
    ],
    [
      "a third of a bill, as it is divided",
      ["Expenses:Food 3.333333333333333333333333333 USD", TIP],
      "-5.8 USD",
      "-5.83 USD",
      "2.5 USD",
    ],
    [
      "a commodity that is no money",
      ["Assets:Coins 0.12345678 BTC", "Expenses:Fees 0.0001 BTC"],
      "-0.1236 BTC",
      "-0.12355678 BTC",
      "0.0001 BTC",
    ],
    [
      "a price in points",
      ["Assets:Broker 3.5 NEW @ 0.5 PTS", "Expenses:Fees 0.5 PTS"],
      "-2.2 PTS",
      "-2.25 PTS",
      "0.5 PTS",
    ],
  ])("is found in %s", async (_, postings, booked, exact, coarse) => {
    const [message, ...more] = await messagesOf(entry([...postings, BANK]));
    expect(more).toEqual([]);
    expect(message).toContain(`would book ${booked} to it, not the ${exact} `);
    expect(message).toContain(`because ${coarse} is written with `);
    expect(message).toContain(`its amount: \`${BANK} ${exact}\``);
  });

  it("is found from the first line of its entry, as appended text gives it", async () => {
    const tea = entry(["Expenses:Food 3.00 USD", BANK], "tea");
    const ledger = ledgerOf(`${HELD}\n${DINNER}\n${tea}`);
    const startLine = HELD.split("\n").length;
    const from = (line: number) =>
      withEntryErrors([], ledger, [
        { file: "main.bean", startLine: line, lineCount: 1 },
      ]);
    expect(await from(startLine)).toHaveLength(1);
    expect(await from(startLine + DINNER.split("\n").length)).toEqual([]);
  });

  it("is found in the gain of a sale", async () => {
    const sale = [
      "Assets:Broker -1 ACME {100.33 USD, 2024-03-01} @ 120.5 USD",
      "Assets:Cash 120.5 USD",
      "Income:Gains",
    ];
    expect(await messagesOf(entry(sale))).toEqual([
      expect.stringContaining(
        "would book -20.2 USD to it, not the -20.17 USD that",
      ),
    ]);
  });

  it("gives the posting every amount that it stands for", async () => {
    const euros = ["Expenses:Food 3.25 EUR", "Expenses:Tips 1.5 EUR"];
    const amounts = `\`${CARD} -14.84 USD\` and \`${CARD} -4.75 EUR\``;
    expect(await messagesOf(entry([FOOD, TIP, ...euros, CARD]))).toEqual([
      expect.stringContaining(amounts),
      `${CARD} states no amount either, and would get -4.8 EUR, not -4.75 EUR, because 1.5 EUR is written with 1 decimal. Write amounts in EUR with at least 2 decimals, as \`1.50 EUR\`, or give the posting its amount: ${amounts}`,
    ]);
    expect(await messagesOf(entry([FOOD, TIP, euros[0]!, CARD]))).toEqual([
      expect.stringContaining(
        `\`${CARD} -14.84 USD\` and \`${CARD} -3.25 EUR\``,
      ),
    ]);
  });

  it("is told its amount alone where a cost or a price may set the tolerance", async () => {
    const option = 'option "infer_tolerance_from_cost" "TRUE"\n';
    const abroad = entry(["Expenses:Food 81.23 EUR @ 1.0937 USD", TIP, BANK]);
    expect(await messagesOf(abroad, option)).toEqual([
      `${BANK} states no amount, and Beancount would book -91.3 USD to it, not the -91.34 USD that the other postings leave, because the ledger's tolerance options round it. Give the posting its amount: \`${BANK} -91.34 USD\``,
    ]);
    expect(await messagesOf(DINNER, option)).toEqual([
      expect.stringContaining("as `2.50 USD`"),
    ]);
  });

  it("is judged once a sale of its entry has its lot and its gain", async () => {
    const codesOf = async (sale: string) =>
      (await errorsOf(entry([sale, TIP, "Assets:Cash"]))).map(
        ({ code }) => code,
      );
    expect(await codesOf("Assets:Broker -1 ACME @ 120.55 USD")).toEqual([
      "UNNAMED_LOT",
    ]);
    expect(
      await codesOf(
        "Assets:Broker -1 ACME {100.33 USD, 2024-03-01} @ 120.55 USD",
      ),
    ).toEqual(["UNTAKEN_GAIN"]);
  });

  it("is not hidden by such an error of another entry", async () => {
    const sale = entry(["Assets:Broker -1 ACME @ 120.55 USD", "Assets:Cash"]);
    for (const both of [`${DINNER}\n${sale}`, `${sale}\n${DINNER}`]) {
      const codes = (await errorsOf(both)).map(({ code }) => code);
      expect(codes.sort()).toEqual(["ROUNDED_AMOUNT", "UNNAMED_LOT"]);
    }
  });
});

describe("a posting with no amount is left alone", () => {
  it.each<[string, string[]]>([
    ["beside amounts with their cents", [FOOD, "Expenses:Tips 2.50 USD", CARD]],
    ["beside a whole number", [FOOD, "Expenses:Tips 2 USD", CARD]],
    ["beside one decimal throughout", ["Expenses:Food 12.3 USD", TIP, CARD]],
    ["beside cents that add up", ["Expenses:Food 12.30 USD", TIP, CARD]],
    [
      "where a rate is rounded to the cent",
      ["Expenses:Food 80.00 EUR @ 1.0937 USD", "Expenses:Tips 3.50 USD", BANK],
    ],
    [
      "where a rate lands on the decimal",
      ["Expenses:Food 80.00 EUR @ 1.0937 USD", TIP, BANK],
    ],
    [
      "where a total divided by its units leaves a residue",
      ["Assets:Broker 3 NEW {33.33666666666666666666666667 USD}", FOOD, BANK],
    ],
    [
      "where less than a cent is lost",
      ["Expenses:Food 33.333 USD", "Expenses:Tips 66.67 USD", CARD],
    ],
    [
      "where a yen has no cents",
      ["Expenses:Food 100.25 JPY", "Expenses:Tips 0.5 JPY", CARD],
    ],
    ["with a price of its own", [FOOD, TIP, `${BANK} EUR @ 1.17 USD`]],
    ["where every amount is typed", [FOOD, TIP, `${CARD} -14.84 USD`]],
    ["where the rounding is typed", [FOOD, TIP, `${CARD} -14.8 USD`]],
  ])("%s", async (_, postings) => {
    expect(await errorsOf(entry(postings))).toEqual([]);
  });

  it("where the ledger's own default tolerance covers it", async () => {
    const withDefault = (value: string) =>
      `option "inferred_tolerance_default" "${value}"\n`;
    expect(await errorsOf(DINNER, withDefault("USD:0.05"))).toEqual([]);
    expect(await errorsOf(DINNER, withDefault("USD:0.01"))).toHaveLength(1);
    // `*` sets no tolerance for a currency that is written with decimals.
    expect(await errorsOf(DINNER, withDefault("*:0.05"))).toHaveLength(1);
  });

  it("where the ledger had it already", async () => {
    const held = `${HELD}\n${DINNER}`;
    const tea = entry(["Expenses:Food 3.00 USD", CARD], "tea");
    expect(await errorsOf(tea, held)).toEqual([]);
  });

  it("with no parse at all, where every amount is typed", async () => {
    const typed = entry([FOOD, TIP, `${CARD} -14.8 USD`]);
    await errorsOf(typed, "");
    // What the entry below it leaves open is not its own.
    const first = [{ file: "main.bean", startLine: 0, lineCount: 1 }];
    await withEntryErrors([], ledgerOf(`${typed}\n${DINNER}`), first);
    expect(parseLedgerFiles).not.toHaveBeenCalled();
  });

  it("with no parse that places each entry, where none of its day is off", async () => {
    await errorsOf(
      entry([FOOD, CARD]),
      `${HELD}\n${DINNER.replace("2026-08-20", "2026-08-19")}`,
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

  it("is refused where it brings the rounding", async () => {
    const exact = DINNER.replace("2.5 USD", "2.50 USD");
    expect(await edited(exact, DINNER)).toHaveLength(1);
    expect(await edited(DINNER, exact)).toEqual([]);
  });

  it.each([
    ["its narration", '"dinner"', '"dinner with Ana"'],
    ["its date", "2026-08-20", "2026-08-21"],
    ["an account", "Expenses:Tips", "Expenses:Service"],
    ["the account of the posting", CARD, BANK],
  ])("is taken where the entry had it, and %s changes", async (_, was, now) => {
    expect(await edited(DINNER, DINNER.replace(was, now))).toEqual([]);
  });

  it("is refused where the entry had another, and its amounts change", async () => {
    const now = DINNER.replace("12.34", "12.37");
    expect(await edited(DINNER, now)).toEqual([
      expect.objectContaining({
        message: expect.stringContaining("not the -14.87 USD"),
      }),
    ]);
  });
});
