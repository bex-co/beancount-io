import { parseLedgerFiles } from "@/foundation/rustledger";
import { withLotErrors } from "../unnamed-lots";
import { bookedLedger } from "./booked-ledger";

// w31-routine/800: a sale whose cash is left to fill gets the cost of its lot,
// not what it sold for, and bean-check calls that valid. The engine cannot boot
// under jest, so the parse is a stub; `scripts/untaken-gains.ts` runs the same
// rule, and sends each correction back, on the live engine.
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

beforeEach(() => {
  (parseLedgerFiles as jest.Mock).mockImplementation(
    async (
      files: Record<string, string>,
      _entryPoint: string,
      { includeSourceDetails }: { includeSourceDetails?: boolean },
    ) => bookedLedger(files["main.bean"]!, includeSourceDetails === true),
  );
});

const HELD = `2024-01-01 open Assets:Broker
2024-01-01 open Income:CapitalGains
2024-03-01 * "buy"
  Assets:Broker 10 ACME {100 USD}
  Assets:Broker 10 BOND {985.00 USD}
  Assets:Broker 1000 FUND {12.3456 USD}
  Assets:Broker 10 SAP {100 EUR}
  Assets:Other 1 FUND {1 USD}
  Assets:Etrade
2024-03-02 * "sell to open"
  Assets:Broker -1 PUT150 {150 USD}
  Assets:Etrade`;
const LOT = "{100 USD, 2024-03-01}";
const SALE = `Assets:Broker -4 ACME ${LOT} @ 120 USD`;
const LOSS = SALE.replace("120", "80");
const PUT = "Assets:Broker 1 PUT150 {150 USD, 2024-03-02}";
const BOND = "Assets:Broker -10 BOND {985.00 USD, 2024-03-01} @ 1000.00 USD";
const FUND = "Assets:Broker -1000 FUND {12.3456 USD, 2024-03-01}";
const CASH = "Assets:Cash";
const GAINS = "Income:CapitalGains";

const entry = (...postings: string[]) =>
  ['2026-08-20 * "sell"', ...postings.map((line) => `  ${line}`)].join("\n");
const ledgerOf = (text: string) => ({
  files: { "main.bean": text },
  entryPoint: "main.bean",
});
const linesOf = (held: string, written: string) => [
  {
    file: "main.bean",
    startLine: held.split("\n").length,
    lineCount: written.split("\n").length,
  },
];

/** The errors of `written` added to `held`, whose lines alone are judged. */
const errorsOf = (written: string, held = HELD) =>
  withLotErrors([], ledgerOf(`${held}\n${written}`), linesOf(held, written));
const messagesOf = async (written: string, held?: string) =>
  (await errorsOf(written, held)).map(({ message }) => message);

describe("a sale whose gain no posting takes", () => {
  it("is refused with what the cash would get, and the postings to send", async () => {
    expect(await errorsOf(entry(SALE, CASH))).toEqual([
      {
        code: "UNTAKEN_GAIN",
        severity: "error",
        source: {
          filename: "main.bean",
          lineno: HELD.split("\n").length + 2,
        },
        message:
          "Assets:Broker -4 ACME {100 USD, 2024-03-01} @ 120 USD is worth 480 USD at its price and 400 USD at its cost, and no posting takes the gain of 80 USD. Beancount weighs a lot at its cost, so Assets:Cash, which states no amount, would get 400 USD. Give Assets:Cash its amount, and book the gain to Income:CapitalGains, as the one posting with no amount: `Assets:Cash 480 USD`",
      },
    ]);
  });

  it.each<[name: string, postings: string[], ...says: string[]]>([
    ["a loss", [LOSS, CASH], "the loss of 80 USD", "`Assets:Cash 320 USD`"],
    [
      "a fee beside it",
      [SALE, "Expenses:Fees 4.35 USD", CASH],
      "the gain of 80 USD",
      "`Assets:Cash 475.65 USD`",
    ],
    [
      "a gain of a cent",
      [SALE.replace("-4", "-1").replace("120", "100.01"), CASH],
      "the gain of 0.01 USD",
      "`Assets:Cash 100.01 USD`",
    ],
    [
      "an amount that is no whole number, which has its cents",
      [`${FUND.replace("-1000", "-10")} @ 8.64 USD`, CASH],
      "the loss of 37.06 USD",
      "`Assets:Cash 86.40 USD`",
    ],
    [
      "a dividend beside it",
      [SALE, "Income:Dividends -50 USD", CASH],
      "`Assets:Cash 530 USD`",
    ],
    [
      "a gain of 0 beside it",
      [SALE, "Income:Trading 0 USD", CASH],
      "book the gain to Income:Trading",
    ],
    [
      "a short bought back",
      [`${PUT} @ 40 USD`, CASH],
      "the gain of 110 USD",
      "`Assets:Cash -40 USD`",
    ],
    [
      "a short that expired",
      [`${PUT} @ 0 USD`, CASH],
      "the gain of 150 USD",
      "Leave out Assets:Cash, which gets nothing",
    ],
    [
      "an assignment that books the shares at the strike",
      [`${PUT} @ 0 USD`, "Assets:Broker 100 ACME {150 USD}", CASH],
      "`Assets:Cash -15000 USD`",
    ],
    [
      "several sales",
      [SALE, BOND, CASH],
      "the gain of 230 USD that it and 1 more posting make",
      "`Assets:Cash 10480 USD`",
    ],
    [
      "sales in two currencies",
      [SALE, "Assets:Broker -5 SAP {100 EUR, 2024-03-01} @ 90 EUR", CASH],
      "the gain of 80 USD and the loss of 50 EUR",
      "`Assets:Cash 480 USD` and `Assets:Cash 450 EUR`",
    ],
    [
      "a part that only moves",
      [SALE, `Assets:Other 1 ACME ${LOT}`, CASH],
      "the gain of 60 USD",
      "`Assets:Cash 360 USD`",
      `\`Assets:Broker -3 ACME ${LOT} @ 120 USD\` and \`Assets:Broker -1 ACME ${LOT}\``,
    ],
    [
      "shares that vest, some of them sold for the tax",
      [
        "Assets:Broker 10 NEW {50 USD}",
        "Assets:Broker -4 NEW {50 USD} @ 60 USD",
        "Income:Salary -500 USD",
        CASH,
      ],
      "`Assets:Cash 240 USD`",
    ],
    [
      "the account that paid for the shares",
      [SALE, "Assets:Etrade"],
      "`Assets:Etrade 480 USD`",
    ],
    ["its own account", [SALE, "Assets:Broker"], "`Assets:Broker 480 USD`"],
    ["a card", [SALE, "Liabilities:Card"], "`Liabilities:Card 480 USD`"],
    [
      "an account that holds such units",
      [`${FUND} @ 15.00 USD`, "Assets:Other"],
      "`Assets:Other 15000 USD`",
      "If the units moved to Assets:Other instead, leave the price out",
      "`Assets:Other 1000 FUND {12.3456 USD, 2024-03-01}`",
    ],
  ])("is refused with %s", async (_name, postings, ...says) => {
    const [message, ...more] = await messagesOf(entry(...postings));
    expect(more).toEqual([]);
    for (const part of says) expect(message).toContain(part);
  });

  it.each<[name: string, postings: string[]]>([
    ["the cash is typed", [SALE, "Assets:Cash 480 USD", GAINS]],
    ["it is sold at its cost", [SALE.replace("120", "100"), CASH]],
    ["its price is the cost, rounded", [`${FUND} @ 12.35 USD`, CASH]],
    ["its gain is typed", [SALE, `${GAINS} -80 USD`, CASH]],
    ["its gain is typed less a fee", [SALE, `${GAINS} -75 USD`, CASH]],
    [
      "its gain is typed in two",
      [SALE, "Expenses:A -50 USD", "Liabilities:B -30 USD", CASH],
    ],
    ["its loss is an expense", [LOSS, "Expenses:Other 80 USD", CASH]],
    [
      "its gain may be in the interest",
      [BOND, "Income:Interest -350 USD", CASH],
    ],
    ["equity takes part of it", [SALE, "Equity:Other -20 USD", CASH]],
    ["it is given away", [SALE, "Expenses:Gifts"]],
    ["it is a contribution", [SALE, "Equity:Partner"]],
    ["it goes to a company", [SALE, "Assets:LLC"]],
    ["it goes to a debtor", [SALE, "Assets:Receivable:Cash"]],
    [
      "the units go on",
      [SALE, `Assets:Other 4 ACME ${LOT}`, "Expenses:Fees 5 USD", CASH],
    ],
    [
      "others come in with its date",
      [SALE, "Assets:Broker 4 NEW {90 USD, 2024-03-01}", CASH],
    ],
    [
      "others of the same cost come in",
      [SALE, "Assets:Broker 5 NEW {80 USD}", "Expenses:Fees 1 USD", CASH],
    ],
    [
      "an option goes into the cost of its shares",
      [`${PUT} @ 0 USD`, "Assets:Broker 100 NEW {148.50 USD}", CASH],
    ],
    ["it opens a short", ["Assets:Broker -1 CALL9 {40 USD} @ 41 USD", CASH]],
    ["it has no price", [SALE.split(" @")[0]!, CASH]],
  ])("is written where %s", async (_name, postings) => {
    expect(await messagesOf(entry(...postings))).toEqual([]);
  });

  it("is written where an entry of that day books the gain", async () => {
    const apart = `${HELD}\n2026-08-20 * "gain"\n  ${CASH} 80 USD\n  ${GAINS}`;
    expect(await messagesOf(entry(SALE, CASH), apart)).toEqual([]);
  });

  it("explains itself once", async () => {
    const [first, second] = await messagesOf(
      `${entry(SALE, CASH)}\n${entry(SALE, CASH)}`,
    );
    expect(first).toContain("Beancount weighs a lot at its cost");
    expect(second).not.toContain("Beancount weighs a lot at its cost");
    expect(second).toContain("`Assets:Cash 480 USD`");
  });

  it("names an income account where the ledger has none for gains", async () => {
    const [message] = await messagesOf(
      entry(SALE, CASH),
      HELD.replace("open Income:CapitalGains", "open Income:Dividends"),
    );
    expect(message).toContain(
      "book the gain to an income account, such as Income:Gains, as the one",
    );
  });

  it("is not what an edit of an entry that had it does", async () => {
    const before = `${HELD}\n${entry(SALE, CASH)}`;
    const lines = linesOf(HELD, entry(SALE, CASH));
    const edited = (from: string, to: string) =>
      withLotErrors([], ledgerOf(before.replace(from, to)), lines, {
        ledger: ledgerOf(before),
        lines,
      });
    expect(await edited('"sell"', '"sold"')).toEqual([]);
    expect(await edited("-4 ACME", "-5 ACME")).toHaveLength(1);
  });
});

describe("a sale that names no lot, with its cash left to fill", () => {
  const UNNAMED = "Assets:Broker -4 ACME @ 120 USD";

  it.each<[name: string, others: string[], says: string]>([
    [
      "the cash",
      [CASH],
      "Assets:Cash then needs its amount: `Assets:Cash 480 USD`",
    ],
    ["less a fee", ["Expenses:Fees 5 USD", CASH], "`Assets:Cash 475 USD`"],
    ["not the gain typed", [`${GAINS} -80 USD`, CASH], "`Assets:Cash 480 USD`"],
    [
      "with the other sale at its price",
      [BOND, CASH],
      "`Assets:Cash 10480 USD`",
    ],
    [
      "or the fee",
      ["Assets:Cash 475 USD", "Expenses:Fees"],
      "`Expenses:Fees 5 USD`",
    ],
  ])("is told the amount of %s", async (_name, others, says) => {
    const [message, ...more] = await messagesOf(entry(UNNAMED, ...others));
    expect(more).toEqual([]);
    expect(message).toContain(`\`Assets:Broker -4 ACME ${LOT} @ 120 USD\``);
    expect(message).toContain(says);
  });

  it("is told that the cash needs one where other income may be the gain", async () => {
    const [message] = await messagesOf(
      entry(UNNAMED, "Income:Bank -50 USD", CASH),
    );
    expect(message).toMatch(/Assets:Cash then needs its amount$/);
  });

  it("is told to leave the cash out where it gets nothing", async () => {
    const [message] = await messagesOf(
      entry(UNNAMED.replace("120", "0"), CASH),
    );
    expect(message).toContain("Leave out Assets:Cash, which gets nothing");
  });

  it("is told nothing of it where income takes the rest", async () => {
    const [message] = await messagesOf(
      entry(UNNAMED, "Assets:Cash 480 USD", GAINS),
    );
    expect(message).toMatch(/@ 120 USD`$/);
  });
});
