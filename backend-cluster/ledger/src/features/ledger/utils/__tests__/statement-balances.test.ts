import { parseLedgerFiles } from "@/foundation/rustledger";
import { toBeancountErrorsPublic } from "@/features/ledger/service/ledger-data-mappers";
import { withEntryErrors } from "../entry-errors";
import { paddedLedger } from "./padded-ledger";

// w31-routine/802: a pad makes a statement's closing balance hold on its own
// day, and a debt without its sign, and bean-check calls both valid. The engine
// cannot boot under jest, so the parse is a stub; `scripts/statement-balances.ts`
// runs the same rule, and sends each correction back, on the live engine.
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

const parseMock = parseLedgerFiles as jest.Mock;
beforeEach(() => {
  parseMock
    .mockReset()
    .mockImplementation(
      async (
        files: Record<string, string>,
        _entryPoint: string,
        { includeSourceDetails }: { includeSourceDetails?: boolean },
      ) => paddedLedger(files["main.bean"]!, includeSourceDetails === true),
    );
});

const HELD = `2024-01-01 open Assets:Checking
2024-02-01 * "opening"
  Assets:Checking 6764.11 USD
  Liabilities:Card -143.25 USD
  Liabilities:Overpaid 30.00 USD
  Equity:Opening
2024-02-01 * "salary"
  Income:Salary -10.00 USD
  Expenses:Tax
2026-08-20 * "Groceries"
  Assets:Checking -40.00 USD
  Assets:Checking:Pocket -22.10 USD
  Expenses:Food
2026-08-20 * "refused"
  Assets:Checking -1.00 USD
  Expenses:Food
2026-08-20 * "Lunch abroad"
  Assets:Checking -3.00 EUR
  Expenses:Food
2026-08-20 * "Shop"
  Liabilities:Card -20.00 USD
  Liabilities:Store -80.00 USD
  Income:Salary -5.00 USD
  Expenses:Food`;
const pad = (account: string, date = "2026-08-19") =>
  `${date} pad ${account} Equity:Opening`;
const balance = (account: string, amount: string, date = "2026-08-20") =>
  `${date} balance ${account} ${amount}`;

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
/** The errors of `held` with the lines `sent` added, which alone are judged. */
const errorsOf = (sent: string[], held = HELD) => {
  const written = sent.join("\n");
  const text = `${held}\n${written}`;
  return withEntryErrors(
    toBeancountErrorsPublic(paddedLedger(text).errors),
    ledgerOf(text),
    linesOf(held, written),
  );
};
/** What each message, or hint, says to send. */
const toldBy = (texts: (string | null | undefined)[]) =>
  texts.flatMap((text) =>
    [...(text ?? "").matchAll(/`([^`]*)`/gu)].map(([, quoted]) => quoted),
  );

describe("a statement's balance that only a pad makes hold", () => {
  it("is refused on its closing day, with the day's postings and the next day", async () => {
    expect(
      await errorsOf([
        pad("Assets:Checking"),
        balance("Assets:Checking", "6702.01 USD"),
      ]),
    ).toEqual([
      {
        code: "CLOSING_DAY_BALANCE",
        severity: "error",
        source: {
          filename: "main.bean",
          lineno: HELD.split("\n").length + 2,
        },
        message:
          'Assets:Checking holds 6764.11 USD at the start of 2026-08-20 and 6702.01 USD at its end, after that day\'s own postings (-40.00 USD "Groceries", -22.10 USD in Assets:Checking:Pocket "Groceries"), but a balance is checked at the start of its day. The pad of 2026-08-19 from Equity:Opening would put in -62.10 USD and count that day twice. For a closing balance, use the next day\'s date: `2026-08-21 balance Assets:Checking 6702.01 USD`. Nothing is left to pad then, so leave out the pad',
      },
    ]);
  });

  it("is refused without the sign of a debt, with the negative amount", async () => {
    expect(
      await errorsOf([
        pad("Liabilities:Card", "2026-08-31"),
        balance("Liabilities:Card", "163.25 USD", "2026-09-01"),
      ]),
    ).toEqual([
      expect.objectContaining({
        code: "UNSIGNED_BALANCE",
        message:
          "Liabilities:Card holds -163.25 USD at the start of 2026-09-01, and an amount owed is negative in Beancount. The pad of 2026-08-31 from Equity:Opening would put in 326.50 USD and make the debt an asset of 163.25 USD. For 163.25 USD owed, use the negative amount: `2026-09-01 balance Liabilities:Card -163.25 USD`. Nothing is left to pad then, so leave out the pad. If the account really is in credit, record what put it there first",
      }),
    ]);
  });

  it.each<[name: string, sent: string[], told: string[], says: string]>([
    [
      "an amount owed that the books do not have",
      [pad("Liabilities:Card"), balance("Liabilities:Card", "150.00 USD")],
      [balance("Liabilities:Card", "-150.00 USD")],
      "That leaves the pad -6.75 USD to put in, so look for what the books miss first. If it is the balance at the end of 2026-08-20, date it 2026-08-21",
    ],
    [
      "both slips at once",
      [pad("Liabilities:Store"), balance("Liabilities:Store", "80.00 USD")],
      [balance("Liabilities:Store", "-80.00 USD", "2026-08-21")],
      "use the next day's date and the negative amount",
    ],
    [
      "a figure within its tolerance",
      [pad("Assets:Checking"), balance("Assets:Checking", "6702 ~ 0.02 USD")],
      [balance("Assets:Checking", "6702 ~ 0.02 USD", "2026-08-21")],
      "would put in -62.11 USD",
    ],
    [
      "a figure that is a cent off, as Beancount allows",
      [pad("Assets:Checking"), balance("Assets:Checking", "6702.02 USD")],
      [balance("Assets:Checking", "6702.02 USD", "2026-08-21")],
      "and 6702.01 USD at its end",
    ],
    [
      "a day on which another pad starts",
      [
        pad("Assets:Checking"),
        balance("Assets:Checking", "6702.01 USD"),
        pad("Assets:Checking", "2026-08-20"),
        balance("Assets:Checking", "6690.00 USD", "2026-09-01"),
      ],
      [balance("Assets:Checking", "6702.01 USD", "2026-08-21")],
      "and 6702.01 USD at its end",
    ],
    [
      "a slip that the next balance of the same write hides",
      [
        pad("Assets:Checking"),
        balance("Assets:Checking", "6702.01 USD"),
        balance("Assets:Checking", "6639.91 USD", "2026-09-01"),
      ],
      [balance("Assets:Checking", "6702.01 USD", "2026-08-21")],
      "count that day twice",
    ],
    [
      "a slip below a pad that is right, and one above it",
      [
        pad("Assets:Checking"),
        balance("Assets:Checking", "6702.01 USD"),
        pad("Assets:Checking", "2026-08-24"),
        balance("Assets:Checking", "6700.00 USD", "2026-08-25"),
        '2026-08-27 * "Bus"',
        "  Assets:Checking -5.00 USD",
        "  Expenses:Bus",
        pad("Assets:Checking", "2026-08-26"),
        balance("Assets:Checking", "6695.00 USD", "2026-08-27"),
      ],
      [
        balance("Assets:Checking", "6702.01 USD", "2026-08-21"),
        balance("Assets:Checking", "6695.00 USD", "2026-08-28"),
      ],
      "count that day twice",
    ],
    [
      "the amount owed in the morning, which is not the day's",
      [pad("Liabilities:Card"), balance("Liabilities:Card", "143.25 USD")],
      [balance("Liabilities:Card", "-143.25 USD")],
      "holds -143.25 USD at the start of 2026-08-20, and an amount owed",
    ],
    [
      "two statements, the second read without what the first pad put in",
      [
        pad("Assets:Checking"),
        balance("Assets:Checking", "6702.01 USD"),
        pad("Liabilities:Card", "2026-08-31"),
        '2026-08-25 * "Bus"',
        "  Assets:Checking -2.01 USD",
        "  Expenses:Bus",
        pad("Assets:Checking", "2026-08-24"),
        balance("Assets:Checking", "6700.00 USD", "2026-08-25"),
        balance("Liabilities:Card", "163.25 USD", "2026-09-01"),
      ],
      [
        balance("Assets:Checking", "6702.01 USD", "2026-08-21"),
        balance("Assets:Checking", "6700.00 USD", "2026-08-26"),
        balance("Liabilities:Card", "-163.25 USD", "2026-09-01"),
      ],
      "use the next day's date",
    ],
  ])("says what to send for %s", async (_name, sent, told, says) => {
    const messages = (await errorsOf(sent)).map(({ message }) => message);
    expect(toldBy(messages)).toEqual(told);
    expect(messages[0]).toContain(says);
  });

  it("names three postings of a day at most", async () => {
    const held = `${HELD}\n${[1, 2, 3, 4, 5]
      .map(
        (cents) =>
          `2026-09-05 * "t${cents}"\n  Assets:Checking -0.0${cents} USD\n  Expenses:Food`,
      )
      .join("\n")}`;
    const [error] = await errorsOf(
      [
        pad("Assets:Checking", "2026-09-04"),
        balance("Assets:Checking", "6701.86 USD", "2026-09-05"),
      ],
      held,
    );
    expect(error!.message).toContain(
      '(-0.01 USD "t1", -0.02 USD "t2", -0.03 USD "t3", 2 more)',
    );
  });

  it("is told of a pad that the ledger has", async () => {
    const [error] = await errorsOf(
      [balance("Assets:Checking", "6702.01 USD")],
      `${HELD}\n${pad("Assets:Checking", "2026-08-01")}`,
    );
    expect(error!.message).toContain("The pad of 2026-08-01 from");
    expect(error!.message).toMatch(/then, so delete that pad$/);
  });

  it("keeps a pad that another currency needs", async () => {
    const [error, ...more] = await errorsOf([
      pad("Assets:Checking"),
      balance("Assets:Checking", "6702.01 USD"),
      balance("Assets:Checking", "9.00 EUR"),
    ]);
    expect(more).toEqual([]);
    expect(error!.message).toMatch(/6702\.01 USD`$/);
    const [exact, off] = await errorsOf([
      '2026-08-02 * "abroad"',
      "  Liabilities:Card -10.00 EUR",
      "  Expenses:Food",
      pad("Liabilities:Card"),
      balance("Liabilities:Card", "143.25 USD"),
      balance("Liabilities:Card", "15.00 EUR"),
    ]);
    expect(exact!.message).not.toContain("leave out the pad");
    expect(off!.message).toContain("That leaves the pad -5.00 EUR to put in");
  });

  it("is refused where the ledger's next balance fails all the same", async () => {
    const held = [
      HELD,
      pad("Assets:Checking", "2026-08-01"),
      balance("Assets:Checking", "1.00 USD", "2026-09-30"),
    ].join("\n");
    const sent = [balance("Assets:Checking", "6702.01 USD")];
    expect((await errorsOf(sent, held))[0]!.code).toBe("CLOSING_DAY_BALANCE");
  });

  it("is judged by the ledger's own name for liabilities", async () => {
    const held = HELD.replaceAll("Liabilities", "Debts");
    const sent = [pad("Debts:Card"), balance("Debts:Card", "143.25 USD")];
    expect(await errorsOf(sent, held)).toEqual([]);
    const named = `option "name_liabilities" "Debts"\n${held}`;
    expect(await errorsOf(sent, named)).toHaveLength(1);
  });

  it.each<[name: string, sent: string[], held?: string]>([
    [
      "a day with no postings",
      [
        pad("Assets:Checking", "2026-08-09"),
        balance("Assets:Checking", "6700.00 USD", "2026-08-10"),
      ],
    ],
    [
      "a gap that the day's postings do not explain",
      [pad("Assets:Checking"), balance("Assets:Checking", "6700.00 USD")],
    ],
    [
      "an opening balance on the account's first day",
      [pad("Assets:New"), balance("Assets:New", "500.00 USD")],
    ],
    ["the balance of the morning", [balance("Assets:Checking", "6764.11 USD")]],
    [
      "an amount owed with its sign",
      [pad("Liabilities:Card"), balance("Liabilities:Card", "-150.00 USD")],
    ],
    [
      "a card with nothing on it",
      [pad("Liabilities:New"), balance("Liabilities:New", "150.00 USD")],
    ],
    [
      "a card that is in credit",
      [
        pad("Liabilities:Overpaid"),
        balance("Liabilities:Overpaid", "40.00 USD"),
      ],
    ],
    [
      "income on its day",
      [pad("Income:Salary"), balance("Income:Salary", "-15.00 USD")],
    ],
    [
      "income without its sign",
      [pad("Income:Salary"), balance("Income:Salary", "10.00 USD")],
    ],
    [
      "a pad that the ledger's next balance needs",
      [balance("Assets:Checking", "6702.01 USD")],
      [
        HELD,
        pad("Assets:Checking", "2026-08-01"),
        balance("Assets:Checking", "6639.91 USD", "2026-09-30"),
      ].join("\n"),
    ],
  ])("leaves %s as it was", async (_name, sent, ...[held]) => {
    expect(await errorsOf(sent, held)).toEqual([]);
  });
});

describe("a statement's balance with no pad", () => {
  it("fails as it did, and its hint gives the reason", async () => {
    const [day, sign] = await errorsOf([
      balance("Assets:Checking", "6702.01 USD"),
      balance("Liabilities:Card", "150.00 USD"),
    ]);
    expect(day).toMatchObject({
      code: "E2001",
      message:
        "Balance failed for Assets:Checking: expected 6702.01 USD, got 6764.11 USD (62.10 too much)",
      hint: expect.stringMatching(
        /checked at the start of its day\. For a closing balance, use the next day's date: `2026-08-21 balance Assets:Checking 6702\.01 USD`\. It needs no pad$/,
      ),
    });
    expect(sign!.hint).toContain(
      "`2026-08-20 balance Liabilities:Card -150.00 USD`. The books are then still 6.75 USD off, so look for what they miss",
    );
    const [past] = await errorsOf([
      balance("Assets:Checking", "6702 ~ 0.02 USD"),
    ]);
    expect(past!.code).toBe("E2002");
    expect(past!.hint).toContain("`2026-08-21 balance Assets:Checking 6702");
  });

  it("has no hint where no slip explains it", async () => {
    const [error] = await errorsOf([balance("Assets:Checking", "1.00 USD")]);
    expect(error).toMatchObject({ code: "E2001", hint: null });
  });

  it("holds again once the slip above it is corrected", async () => {
    const errors = await errorsOf([
      '2026-08-02 * "abroad"',
      "  Liabilities:Card -10.00 EUR",
      "  Expenses:Food",
      pad("Liabilities:Card"),
      balance("Liabilities:Card", "143.25 USD"),
      pad("Assets:Checking"),
      balance("Assets:Checking", "6702.01 USD"),
      balance("Liabilities:Card", "10.00 EUR", "2026-08-22"),
      balance("Liabilities:Card", "-163.25 USD", "2026-09-01"),
      balance("Liabilities:Card", "-1.00 USD", "2026-09-02"),
    ]);
    expect(
      errors.flatMap(({ code, hint }) => (code === "E2001" ? [hint] : [])),
    ).toEqual([
      "This balance holds once the one of 2026-08-20 for Liabilities:Card is corrected",
      null,
    ]);
    expect(errors).toHaveLength(5);
  });
});

describe("what a write does not bring", () => {
  const SLIP = [
    pad("Assets:Checking"),
    balance("Assets:Checking", "6702.01 USD"),
  ];

  it("is not judged, and a write with no balance parses nothing more", async () => {
    const held = [HELD, ...SLIP].join("\n");
    const sent = ['2026-09-01 * "x"', "  Assets:New 1 USD", "  Expenses:Food"];
    expect(await errorsOf(sent, held)).toEqual([]);
    expect(parseMock).not.toHaveBeenCalled();
    expect(
      await errorsOf(
        [balance("Assets:Checking", "6639.91 USD", "2026-09-01")],
        held,
      ),
    ).toEqual([]);
  });

  it("parses once for a balance with no slip", async () => {
    await errorsOf([balance("Assets:Checking", "6764.11 USD")]);
    expect(parseMock).toHaveBeenCalledTimes(1);
  });

  it("is an edit's own only where the balance did not have the slip", async () => {
    const edit = (before: string, after: string) => {
      const held = `${HELD}\n${SLIP[0]}`;
      return withEntryErrors(
        [],
        ledgerOf(`${held}\n${after}`),
        linesOf(held, after),
        {
          ledger: ledgerOf(`${held}\n${before}`),
          lines: linesOf(held, before),
        },
      );
    };
    expect(await edit(SLIP[1]!, `${SLIP[1]!}\n  note: "kept"`)).toEqual([]);
    expect(
      await edit(balance("Assets:Checking", "6764.11 USD"), SLIP[1]!),
    ).toHaveLength(1);
  });
});
