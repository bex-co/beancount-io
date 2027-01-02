import { parseLedgerFiles } from "@/foundation/rustledger";
import { withLotErrors } from "../unnamed-lots";
import { bookedLedger } from "./booked-ledger";

// w31-routine/801: a lot given up by an account that does not hold it opens a
// short there, and bean-check calls that valid. The engine cannot boot under
// jest, so the parse is a stub; `scripts/unheld-lots.ts` runs the same rule,
// and sends each correction back, on the live engine.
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
2024-01-01 open Assets:None "NONE"
2024-01-01 open Assets:Average "AVERAGE"
2024-01-01 open Income:CapitalGains
2024-03-01 * "buy"
  Assets:Broker 6 ACME {100 USD}
  Assets:Average 4 FUND {12 USD}
  Assets:Cash
2024-06-03 * "buy"
  Assets:Ira 5 ACME {150 USD}
  Assets:Cash
2026-08-03 * "sell to open"
  Assets:Broker -1 PUT {150 USD}
  Assets:Cash`;
const LOT = "{100 USD, 2024-03-01}";
const SOLD = `-5 ACME ${LOT} @ 120 USD`;
const CASH = "Assets:Cash 600 USD";
const GAINS = "Income:CapitalGains -100 USD";

const entry = (...postings: string[]) => entryOn("2026-08-24", ...postings);
const entryOn = (date: string, ...postings: string[]) =>
  [`${date} * "case"`, ...postings.map((line) => `  ${line}`)].join("\n");
const SALE = entry(`Assets:New ${SOLD}`, CASH, GAINS);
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
/** The postings that each error says to send. */
const toldBy = async (written: string, held?: string) =>
  (await messagesOf(written, held)).map((message) =>
    [...message.matchAll(/`([^`]*)`/gu)].map(([, quoted]) => quoted),
  );

describe("a lot given up by an account that does not hold it", () => {
  it("is refused with the account that does, and the postings to send", async () => {
    expect(await errorsOf(SALE)).toEqual([
      {
        code: "UNHELD_LOT",
        severity: "error",
        source: {
          filename: "main.bean",
          lineno: HELD.split("\n").length + 2,
        },
        message:
          "Assets:New -5 ACME {100 USD, 2024-03-01} @ 120 USD gives up a lot that Assets:New does not hold: it has no ACME at cost on 2026-08-24. Beancount would open a short of 5 ACME there instead. Assets:Broker holds 6 ACME {100 USD, 2024-03-01}. To sell from there, send `Assets:Broker -5 ACME {100 USD, 2024-03-01} @ 120 USD`. If Assets:New had it by then, record first how it got there. To open a short on purpose, send its price as its cost, with no posting for a gain: `Assets:New -5 ACME {120 USD} @ 120 USD`",
      },
    ]);
  });

  it.each<[name: string, sent: string[], told: string[], says?: string]>([
    [
      "a sale whose cost states no date",
      ["Assets:New -5 ACME {100 USD} @ 120 USD", CASH, GAINS],
      [`Assets:Broker ${SOLD}`, "Assets:New -5 ACME {120 USD} @ 120 USD"],
      "Assets:New -5 ACME {100 USD} @ 120 USD gives up a lot",
    ],
    [
      "a sale with its cash left to fill",
      ["Assets:New -5 ACME {100 USD} @ 120 USD", "Assets:Cash"],
      [
        `Assets:Broker ${SOLD}`,
        "Assets:Cash 600 USD",
        "Assets:New -5 ACME {120 USD} @ 120 USD",
      ],
      "Book the gain to Income:CapitalGains, as the one posting with no amount",
    ],
    [
      "a cost that no lot has",
      ["Assets:New -5 ACME {90 USD} @ 120 USD", CASH, "Income:CapitalGains"],
      [`Assets:Broker ${SOLD}`, "Assets:New -5 ACME {120 USD} @ 120 USD"],
      "No lot there costs 90 USD. To sell from there, send",
    ],
    [
      "a sale with no price",
      [`Assets:New -5 ACME ${LOT}`, "Assets:Cash 500 USD"],
      [`Assets:Broker -5 ACME ${LOT}`, "Assets:New -5 ACME {100 USD}"],
      "send its cost with no date",
    ],
    [
      "a mistyped ticker",
      ["Assets:Broker -5 ACM {100 USD} @ 120 USD", CASH, GAINS],
      [`Assets:Broker ${SOLD}`],
      "No account holds ACM at cost. Assets:Broker holds 6 ACME",
    ],
    [
      "a commodity that no account has",
      [`Assets:New ${SOLD.replace("ACME", "GONE")}`, CASH, GAINS],
      [`Assets:New 5 GONE ${LOT}`, "Assets:New -5 GONE {120 USD} @ 120 USD"],
      "No account holds GONE at cost, so check the commodity",
    ],
    [
      "a split of what no account has",
      ["Assets:New -6 GONE {100 USD}", "Assets:New 12 GONE {50 USD}"],
      [],
      "If Assets:New did hold it, record first what brought it there",
    ],
    [
      "a return of capital on what no account has",
      [
        "Assets:New -5 GONE {100 USD}",
        "Assets:New 5 GONE {98 USD, 2024-03-01}",
        "Assets:Cash 10 USD",
      ],
      [],
    ],
    [
      "more units than any account has",
      [`Assets:New ${SOLD.replace("-5", "-9")}`, CASH, GAINS],
      ["Assets:New -9 ACME {120 USD} @ 120 USD"],
      "Assets:Broker holds 6 ACME {100 USD, 2024-03-01}; Assets:Ira holds 5 ACME {150 USD, 2024-06-03}. That is not what the entry gives up",
    ],
    [
      "lots that two accounts hold",
      [
        `Assets:New ${SOLD}`,
        "Assets:New -2 ACME {150 USD} @ 120 USD",
        "Assets:Cash 840 USD",
        "Income:CapitalGains -40 USD",
      ],
      [
        `Assets:Broker ${SOLD}`,
        "Assets:Ira -2 ACME {150 USD, 2024-06-03} @ 120 USD",
      ],
      "Name the account that holds each lot",
    ],
    [
      "a transfer the wrong way round",
      ["Assets:New -5 ACME {100 USD}", "Assets:Broker 5 ACME {100 USD}"],
      [`Assets:Broker -5 ACME ${LOT}`, `Assets:New 5 ACME ${LOT}`],
      "For a transfer the other way",
    ],
    [
      "a transfer from an account that has none",
      ["Assets:New -5 ACME {100 USD}", "Assets:Ira 5 ACME {100 USD}"],
      [`Assets:Broker -5 ACME ${LOT}`, `Assets:Ira 5 ACME ${LOT}`],
      "To move the units from there",
    ],
    [
      "a transfer of fewer units than it gives up",
      [`Assets:New -5 ACME ${LOT}`, `Assets:Ira 4 ACME ${LOT}`],
      [`Assets:Broker -5 ACME ${LOT}`],
      "Give the postings that take the units that cost and date too",
    ],
    [
      "a split",
      [`Assets:New -6 ACME ${LOT}`, "Assets:New 12 ACME {50 USD}"],
      [
        `Assets:Broker -6 ACME ${LOT}`,
        "Assets:Broker 12 ACME {50 USD, 2024-03-01}",
      ],
      "To record it there, name that account in each posting",
    ],
    [
      "a split that states no date",
      ["Assets:New -6 ACME {100 USD}", "Assets:New 12 ACME {50 USD}"],
      [
        `Assets:Broker -6 ACME ${LOT}`,
        "Assets:Broker 12 ACME {50 USD, 2024-03-01}",
      ],
    ],
    [
      "a split beside one of what the account holds",
      [
        "Assets:Ira -5 ACME {150 USD, 2024-06-03}",
        "Assets:Ira 10 ACME {75 USD, 2024-06-03}",
        `Assets:Ira -6 ACME ${LOT}`,
        "Assets:Ira 12 ACME {50 USD, 2024-03-01}",
      ],
      [
        `Assets:Broker -6 ACME ${LOT}`,
        "Assets:Broker 12 ACME {50 USD, 2024-03-01}",
      ],
    ],
    [
      "a return of capital on a lot with no date",
      [
        "Assets:New -5 ACME {100 USD}",
        "Assets:New 5 ACME {98 USD, 2024-03-01}",
        "Assets:Cash 10 USD",
      ],
      [
        `Assets:Broker -5 ACME ${LOT}`,
        "Assets:Broker 5 ACME {98 USD, 2024-03-01}",
      ],
    ],
    [
      "a split of a cost that no lot has",
      ["Assets:New -2 ACME {90 USD, 2024-03-01}", "Assets:New 4 ACME {45 USD}"],
      [],
      "check the number and the cost",
    ],
    [
      "a ticker change",
      [`Assets:New -5 ACME ${LOT}`, `Assets:New 5 NEXT ${LOT}`],
      [`Assets:Broker -5 ACME ${LOT}`, `Assets:Broker 5 NEXT ${LOT}`],
    ],
    [
      "a ticker change that states one date",
      ["Assets:New -5 ACME {100 USD}", `Assets:New 5 NEXT ${LOT}`],
      [`Assets:Broker -5 ACME ${LOT}`, `Assets:Broker 5 NEXT ${LOT}`],
    ],
    [
      "a ticker change that states no date",
      ["Assets:New -5 ACME {100 USD}", "Assets:New 5 NEXT {100 USD}"],
      [`Assets:Broker -5 ACME ${LOT}`, "Assets:Broker 5 NEXT {100 USD}"],
    ],
    [
      "a transfer at a cost that no lot has",
      ["Assets:New -5 ACME {90 USD}", "Assets:Zed 5 ACME {90 USD}"],
      [`Assets:Broker -5 ACME ${LOT}`, `Assets:Zed 5 ACME ${LOT}`],
      "No lot there costs 90 USD",
    ],
    [
      "a sale beside a short that is closed",
      [
        "Assets:Broker 1 PUT {150 USD, 2026-08-03} @ 40 USD",
        "Assets:Broker -5 GONE {100 USD, 2026-08-20} @ 120 USD",
        "Assets:Cash 560 USD",
        "Income:CapitalGains -210 USD",
      ],
      [
        "Assets:Broker 5 GONE {100 USD, 2026-08-20}",
        "Assets:Broker -5 GONE {120 USD} @ 120 USD",
      ],
    ],
    [
      "a lot older than the short that is closed",
      [
        "Assets:Broker 1 PUT {150 USD, 2026-08-03}",
        "Assets:Broker -5 GONE {100 USD, 2026-07-01}",
        "Assets:Cash 350 USD",
      ],
      [
        "Assets:Broker 5 GONE {100 USD, 2026-07-01}",
        "Assets:Broker -5 GONE {100 USD}",
      ],
    ],
    [
      "units bought back at a cost with no date",
      [
        "Assets:New -5 ACME {100 USD} @ 120 USD",
        "Assets:New 5 ACME {120 USD}",
        "Income:CapitalGains -100 USD",
      ],
      [`Assets:Broker ${SOLD}`, "Assets:Broker 5 ACME {120 USD}"],
    ],
    [
      "units sold and bought back",
      [
        `Assets:New ${SOLD}`,
        "Assets:New 5 ACME {120 USD}",
        "Income:CapitalGains -100 USD",
      ],
      [`Assets:Broker ${SOLD}`, "Assets:Broker 5 ACME {120 USD}"],
    ],
    [
      "units given away",
      [`Assets:New -5 ACME ${LOT}`, "Expenses:Gifts 500 USD"],
      [`Assets:Broker -5 ACME ${LOT}`],
      "To take the units from there",
    ],
    [
      "units given up beside a purchase elsewhere",
      [
        `Assets:New -5 ACME ${LOT}`,
        "Assets:Ira 5 ACME {110 USD}",
        "Assets:Cash -50 USD",
      ],
      [`Assets:Broker -5 ACME ${LOT}`],
    ],
    [
      "units of an average",
      ["Assets:New -4 FUND {12 USD} @ 15 USD", CASH, GAINS],
      [
        "Assets:Average -4 FUND {} @ 15 USD",
        "Assets:New -4 FUND {15 USD} @ 15 USD",
      ],
      "Assets:Average holds 4 FUND at an average cost",
    ],
  ])("is refused in %s", async (_name, sent, told, says = "") => {
    const written = entry(...sent);
    expect(await toldBy(written)).toEqual([told]);
    expect((await messagesOf(written))[0]).toContain(says);
  });

  it("takes a transfer from a third account before it turns it round", async () => {
    const two = `${HELD}\n${entryOn("2024-03-01", "Assets:Zed 5 ACME {100 USD}", "Assets:Cash")}`;
    const sent = entry(
      "Assets:New -5 ACME {100 USD}",
      "Assets:Broker 5 ACME {100 USD}",
    );
    expect(await toldBy(sent, two)).toEqual([
      [`Assets:Zed -5 ACME ${LOT}`, `Assets:Broker 5 ACME ${LOT}`],
    ]);
  });

  it("is refused beside a short of the same commodity", async () => {
    const [message, ...more] = await messagesOf(
      entry(
        "Assets:New -2 ACME {110 USD} @ 110 USD",
        `Assets:New ${SOLD}`,
        "Assets:Cash 820 USD",
        GAINS,
      ),
    );
    expect(more).toEqual([]);
    expect(message).toContain("it has no ACME at cost on");
    expect(message).toContain(`send \`Assets:Broker ${SOLD}\``);
  });

  it("is refused beyond what the entry gives up of the account's own", async () => {
    const [message, ...more] = await messagesOf(
      entry(
        "Assets:Ira -5 ACME {150 USD, 2024-06-03} @ 120 USD",
        `Assets:Ira ${SOLD}`,
        "Assets:Cash 1200 USD",
      ),
    );
    expect(more).toEqual([]);
    expect(message).toContain(
      "it has no more ACME at cost on 2026-08-24 than the 5 that the entry gives up besides",
    );
    expect(message).not.toContain("To open a short");
  });

  it("is told of another account that could give it up too", async () => {
    const two = `${HELD}\n${entryOn("2024-03-01", "Assets:Zed 5 ACME {100 USD}", "Assets:Cash")}`;
    expect((await messagesOf(SALE, two))[0]).toContain(
      "Assets:Zed could give it up too",
    );
  });

  it("is told the day on which the account takes the lot in", async () => {
    const written = `${SALE}\n${entryOn(
      "2026-08-26",
      `Assets:Broker -5 ACME ${LOT}`,
      `Assets:New 5 ACME ${LOT}`,
    )}`;
    const [message] = await messagesOf(written);
    expect(message).toContain(
      "Assets:New takes that lot in only on 2026-08-26, so check the date",
    );
    expect(message).not.toContain("To open a short");
  });

  it("is told what the entry before it, sent as told, leaves", async () => {
    const [first, second, ...more] = await messagesOf(`${SALE}\n${SALE}`);
    expect(more).toEqual([]);
    expect(first).toContain("Beancount would open a short");
    expect(second).not.toContain("Beancount would open a short");
    expect(second).toContain(
      "Assets:Broker holds 1 ACME {100 USD, 2024-03-01}; Assets:Ira holds 5 ACME",
    );
  });

  it.each<[name: string, postings: string[], held?: string]>([
    ["opens a short", ["Assets:New -5 ACME {120 USD} @ 120 USD", CASH]],
    [
      "opens a short with a fee",
      [
        "Assets:New -5 ACME {120 USD} @ 120 USD",
        "Assets:Cash 599 USD",
        "Expenses:Fees 1 USD",
      ],
    ],
    [
      "opens a short with its fee in the cost",
      ["Assets:New -5 ACME {119.80 USD} @ 120 USD", "Assets:Cash 599 USD"],
    ],
    [
      "opens a short at no price",
      ["Assets:New -5 ACME {100 USD}", "Assets:Cash 500 USD"],
    ],
    [
      "sells more short",
      [`Assets:New -5 ACME ${LOT}`, "Assets:Cash 500 USD"],
      entryOn("2026-08-04", "Assets:New -5 ACME {110 USD}", "Assets:Cash"),
    ],
    [
      "undoes the cover of a short",
      [
        "Assets:New -5 ACME {110 USD, 2026-08-04} @ 90 USD",
        "Assets:Cash 450 USD",
        "Income:CapitalGains 100 USD",
      ],
      `${entryOn("2026-08-04", "Assets:New -5 ACME {110 USD}", "Assets:Cash")}\n${entryOn(
        "2026-08-05",
        "Assets:New 5 ACME {110 USD, 2026-08-04} @ 90 USD",
        "Assets:Cash -450 USD",
        "Income:CapitalGains -100 USD",
      )}`,
    ],
    [
      "rolls a short into one that names its trade day",
      [
        "Assets:Broker 1 PUT {150 USD, 2026-08-03} @ 40 USD",
        "Assets:Broker -1 PUT9 {190 USD, 2026-08-21}",
        "Assets:Cash 150 USD",
        "Income:CapitalGains -110 USD",
      ],
    ],
    [
      "is assigned a short, for shares in another account",
      [
        "Assets:Broker 1 PUT {150 USD, 2026-08-03}",
        "Assets:New -100 GONE {150 USD, 2026-08-20}",
        "Assets:Cash 14850 USD",
      ],
    ],
    [
      "passes on a short whose lot named its trade day",
      [
        "Assets:New 1 CALL {150 USD, 2026-08-04}",
        "Assets:New -100 GONE {150 USD, 2026-08-20}",
        "Assets:Cash 14850 USD",
      ],
      entryOn(
        "2026-08-05",
        "Assets:New -1 CALL {150 USD, 2026-08-04}",
        "Assets:Cash 150 USD",
      ),
    ],
    [
      "splits a short",
      [
        "Assets:Broker 1 PUT {150 USD, 2026-08-03}",
        "Assets:Broker -2 PUT9 {75 USD, 2026-08-03}",
      ],
    ],
    [
      "moves a short",
      [
        "Assets:New -1 PUT {150 USD, 2026-08-03}",
        "Assets:Broker 1 PUT {150 USD, 2026-08-03}",
      ],
    ],
    [
      "splits a short of another account",
      [
        "Assets:New 1 PUT {150 USD, 2026-08-03}",
        "Assets:New -2 PUT {75 USD, 2026-08-03}",
      ],
    ],
    [
      "sells what it brings in",
      [
        `Assets:Broker -5 ACME ${LOT}`,
        `Assets:New 5 ACME ${LOT}`,
        `Assets:New ${SOLD}`,
        CASH,
        GAINS,
      ],
    ],
    [
      "buys and sells at another cost",
      [
        "Assets:New 5 ACME {110 USD}",
        "Assets:New -5 ACME {111 USD} @ 120 USD",
        "Assets:Cash 50 USD",
        "Income:CapitalGains -45 USD",
      ],
    ],
    [
      "buys, and sells short at the cost of a lot elsewhere",
      [
        "Assets:New 5 ACME {110 USD}",
        "Assets:New -5 ACME {100 USD} @ 100 USD",
        "Assets:Cash -45 USD",
        "Income:Dividends -5 USD",
      ],
    ],
    [
      "gives units up for others of an earlier date, at a gain",
      [
        "Assets:New -5 ACME {100 USD}",
        "Assets:New 5 NEXT {98 USD, 2024-03-01}",
        "Assets:Cash 20 USD",
        "Income:CapitalGains -10 USD",
      ],
    ],
    [
      "brings a short in from equity",
      [`Assets:New -5 ACME ${LOT}`, "Equity:Opening 500 USD"],
    ],
    ["gives up what is owed", [`Liabilities:Loan ${SOLD}`, CASH, GAINS]],
    ["is of an account booked NONE", [`Assets:None ${SOLD}`, CASH, GAINS]],
    [
      "follows an entry that could not be booked",
      [`Assets:New ${SOLD}`, CASH, GAINS],
      `2026-08-20 * "refused"\n  Assets:New 5 ACME {100 USD}\n  Assets:Cash 1 USD`,
    ],
  ])(
    "is not what an entry does that %s",
    async (_name, postings, ...[held]) => {
      expect(
        await messagesOf(entry(...postings), held && `${HELD}\n${held}`),
      ).toEqual([]);
    },
  );

  it("is held once another entry of that day brings it in", async () => {
    const moved = entry(
      `Assets:Broker -5 ACME ${LOT}`,
      `Assets:New 5 ACME ${LOT}`,
    );
    expect(await messagesOf(`${moved}\n${SALE}`)).toEqual([]);
    expect(await messagesOf(`${SALE}\n${moved}`)).toEqual([]);
    expect(await messagesOf(`${SALE}\n${moved}\n${SALE}`)).toHaveLength(1);
  });

  it("is not brought in by an entry that could not be booked", async () => {
    const refused =
      '2026-08-24 * "refused"\n  Assets:New 5 ACME {130 USD}\n  Assets:Cash';
    expect(await messagesOf(`${SALE}\n${refused}`)).toHaveLength(1);
  });

  it("is refused where a sale of another lot not held left a short", async () => {
    const before = `${HELD}\n${SALE}`;
    const more = entry(`Assets:New -1 ACME ${LOT}`, "Assets:Cash 100 USD");
    expect(await messagesOf(more, before)).toHaveLength(1);
  });

  it("is an error an entry already had when an edit keeps the posting", async () => {
    const before = `${HELD}\n${SALE}`;
    const lines = linesOf(HELD, SALE);
    const edited = (from: string, to: string) =>
      withLotErrors([], ledgerOf(before.replace(from, to)), lines, {
        ledger: ledgerOf(before),
        lines,
      });
    expect(await edited('"case"', '"sold"')).toEqual([]);
    expect(await edited("-5 ACME", "-4 ACME")).toHaveLength(1);
  });

  it("is the reason for a purchase that then finds no lot", async () => {
    const before = `${HELD}\n${SALE}`;
    const bought =
      '2026-09-01 * "refused"\n  Assets:New 3 ACME {130 USD}\n  Assets:Cash -390 USD';
    const [error] = await withLotErrors(
      [
        {
          message:
            'No matching lot for ACME in Assets:New (2026-09-01, "refused")',
        },
      ],
      ledgerOf(`${before}\n${bought}`),
      linesOf(before, bought),
    );
    expect(error!.message).toBe(
      'No matching lot for ACME in Assets:New: the account is short of ACME since the entry of 2026-08-24 "case", whose posting `Assets:New -5 ACME {100 USD, 2024-03-01} @ 120 USD` gives up a lot that it did not hold. Correct that entry first: `Assets:Broker -5 ACME {100 USD, 2024-03-01} @ 120 USD` (2026-09-01, "refused")',
    );
  });
});
