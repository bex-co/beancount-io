import { parseLedgerFiles } from "@/foundation/rustledger";
import { withLotErrors } from "../unnamed-lots";
import { bookedLedger } from "./booked-ledger";

// w31-routine/799: shares moved or split at a cost with no date pass
// bean-check, which dates them on the day of the move, and a later sale counts
// 29 months as 19 days. The engine cannot boot under jest, so the parse is a
// stub; `scripts/undated-moves.ts` runs the same rule, and sends each
// correction back, on the live engine.
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

beforeEach(() => {
  (parseLedgerFiles as jest.Mock).mockImplementation(
    async (files: Record<string, string>) => bookedLedger(files["main.bean"]!),
  );
});

const HELD = `2024-01-01 open Assets:Broker
2024-01-01 open Assets:None "NONE"
2024-01-01 open Assets:Average "AVERAGE"
2024-03-01 * "buy"
  Assets:Broker 10 ACME {100 USD}
  Assets:None 10 ACME {100 USD}
  Assets:Average 10 ACME {100 USD}
  Liabilities:Short -10 SHO {40 USD}
  Assets:Cash -2600 USD
2024-06-03 * "buy"
  Assets:Broker 10 ACME {150 USD}
  Assets:Cash -1500 USD`;
const MARCH = "Assets:Broker -10 ACME {100 USD, 2024-03-01}";
const JUNE = "Assets:Broker -10 ACME {150 USD, 2024-06-03}";

const entry = (...postings: string[]) =>
  ['2026-08-01 * "move"', ...postings.map((line) => `  ${line}`)].join("\n");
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

/** The postings that each error says to send. */
const toldBy = async (written: string, held?: string) =>
  (await errorsOf(written, held)).map(({ message }) =>
    [...message.matchAll(/`([^`]*)`/gu)]
      .map(([, quoted]) => quoted!)
      .filter((quoted) => quoted.includes(" ")),
  );

describe("units that an entry moves at a cost with no date", () => {
  it("are refused with the day they would get, and the posting to send", async () => {
    const written = entry(MARCH, "Assets:Other 10 ACME {100 USD}");
    expect(await errorsOf(written)).toEqual([
      {
        code: "UNDATED_LOT",
        severity: "error",
        source: {
          filename: "main.bean",
          lineno: HELD.split("\n").length + 3,
        },
        message:
          "Assets:Other 10 ACME {100 USD} states no date, so Beancount would date the lot 2026-08-01, the day of the entry, and a sale would count the time held from then. The entry moves a lot dated 2024-03-01, which keeps its date. Give it as the `date` of the `cost`: `Assets:Other 10 ACME {100 USD, 2024-03-01}`. For a new lot, give 2026-08-01",
      },
    ]);
  });

  it.each<[name: string, sent: string[], told: string[][]]>([
    [
      "a split",
      [MARCH, "Assets:Broker 20 ACME {50 USD}"],
      [["Assets:Broker 20 ACME {50 USD, 2024-03-01}"]],
    ],
    [
      "a split at a cost that is rounded",
      [MARCH, "Assets:Broker 30 ACME {33.3333 USD}"],
      [["Assets:Broker 30 ACME {33.3333 USD, 2024-03-01}"]],
    ],
    [
      "a return of capital",
      [MARCH, "Assets:Broker 10 ACME {95 USD}", "Assets:Cash 50 USD"],
      [["Assets:Broker 10 ACME {95 USD, 2024-03-01}"]],
    ],
    [
      "a return of capital beside a dividend",
      [
        MARCH,
        "Assets:Broker 10 ACME {95 USD}",
        "Income:Dividends -5 USD",
        "Assets:Cash 55 USD",
      ],
      [["Assets:Broker 10 ACME {95 USD, 2024-03-01}"]],
    ],
    [
      "a transfer less a fee in the units",
      [MARCH, "Assets:Other 9 ACME {100 USD}", "Expenses:Fees 100 USD"],
      [["Assets:Other 9 ACME {100 USD, 2024-03-01}"]],
    ],
    [
      "a short",
      [
        "Liabilities:Short 10 SHO {40 USD, 2024-03-01}",
        "Liabilities:Other -10 SHO {40 USD}",
      ],
      [["Liabilities:Other -10 SHO {40 USD, 2024-03-01}"]],
    ],
    [
      "two lots, each at its cost, in another order than they leave",
      [
        MARCH,
        JUNE,
        "Assets:Other 10 ACME {150 USD}",
        "Assets:Other 10 ACME {100 USD}",
      ],
      [
        ["Assets:Other 10 ACME {150 USD, 2024-06-03}"],
        ["Assets:Other 10 ACME {100 USD, 2024-03-01}"],
      ],
    ],
    [
      "two lots, of which one has its date",
      [
        MARCH,
        JUNE,
        "Assets:Broker 20 ACME {50 USD, 2024-03-01}",
        "Assets:Broker 20 ACME {75 USD}",
      ],
      [["Assets:Broker 20 ACME {75 USD, 2024-06-03}"]],
    ],
    [
      "two lots that arrive as one, at what they cost on average",
      [JUNE, MARCH, "Assets:Other 40 ACME {62.5 USD}"],
      [
        [
          "Assets:Other 20 ACME {50 USD, 2024-03-01}",
          "Assets:Other 20 ACME {75 USD, 2024-06-03}",
        ],
      ],
    ],
    [
      "two lots that arrive as one, at another cost",
      [MARCH, JUNE, "Assets:Other 20 ACME {120 USD}", "Assets:Cash 100 USD"],
      [
        [
          "Assets:Other 10 ACME {120 USD, 2024-03-01}",
          "Assets:Other 10 ACME {120 USD, 2024-06-03}",
        ],
      ],
    ],
    [
      "two lots that each give capital back",
      [
        JUNE,
        MARCH,
        "Assets:Broker 10 ACME {100 USD}",
        "Assets:Broker 10 ACME {50 USD}",
        "Assets:Cash 1000 USD",
      ],
      [
        ["Assets:Broker 10 ACME {100 USD, 2024-06-03}"],
        ["Assets:Broker 10 ACME {50 USD, 2024-03-01}"],
      ],
    ],
    [
      "a split beside a purchase of as many units as left",
      [
        MARCH,
        "Assets:Broker 20 ACME {50 USD}",
        "Assets:Broker 10 ACME {60 USD}",
        "Assets:Cash -600 USD",
      ],
      [["Assets:Broker 20 ACME {50 USD, 2024-03-01}"]],
    ],
    [
      "a return of capital that buys more",
      [
        MARCH,
        "Assets:Broker 10 ACME {95 USD}",
        "Assets:Broker 0.5 ACME {100 USD}",
      ],
      [["Assets:Broker 10 ACME {95 USD, 2024-03-01}"]],
    ],
  ])("are told the date of the lot: %s", async (_name, sent, told) => {
    expect(await toldBy(entry(...sent))).toEqual(told);
  });

  it.each<[name: string, ...sent: string[]]>([
    [
      "units sold and bought back, by the price",
      `${MARCH} @ 130 USD`,
      "Assets:Broker 10 ACME {130 USD}",
      "Income:Gains -300 USD",
    ],
    [
      "units sold and bought back, by the income",
      MARCH,
      "Assets:Broker 10 ACME {130 USD}",
      "Income:Gains -300 USD",
    ],
    [
      "units sold at a loss and bought back",
      MARCH,
      "Assets:Broker 10 ACME {80 USD}",
      "Expenses:Losses 200 USD",
    ],
    [
      "a purchase beside a move that has its date",
      MARCH,
      "Assets:Broker 10 ACME {100 USD, 2024-03-01}",
      "Assets:Broker 10 ACME {100 USD}",
      "Assets:Cash -1000 USD",
    ],
    [
      "a purchase beside capital returned",
      MARCH,
      "Assets:Broker 10 ACME {95 USD, 2024-03-01}",
      "Assets:Broker 0.5 ACME {100 USD}",
    ],
    [
      "a purchase beside a fee in the units",
      "Assets:Broker -1 ACME {100 USD, 2024-03-01}",
      "Expenses:Fees 100 USD",
      "Assets:Broker 1 ACME {130 USD}",
      "Assets:Cash -130 USD",
    ],
    ["a swap", MARCH, "Assets:Broker 20 BETA {50 USD}"],
    [
      "a cost that states the day of the entry",
      MARCH,
      "Assets:Other 10 ACME {100 USD, 2026-08-01}",
    ],
    [
      "units out of an account booked NONE",
      "Assets:None -10 ACME {100 USD}",
      "Assets:Other 10 ACME {100 USD}",
    ],
    [
      "units into an account booked NONE",
      MARCH,
      "Assets:None 10 ACME {100 USD}",
    ],
    [
      "units out of an account booked AVERAGE",
      "Assets:Average -10 ACME {100 USD, 2024-03-01}",
      "Assets:Other 10 ACME {100 USD}",
    ],
    ["units given away at cost", MARCH, "Expenses:Gifts 10 ACME {100 USD}"],
  ])("are not %s", async (_name, ...sent) => {
    expect(await errorsOf(entry(...sent))).toEqual([]);
  });

  it("are not units bought on the day they move", async () => {
    const bought = entry(
      "Assets:Broker 4 ACME {170 USD}",
      "Assets:Cash -680 USD",
    );
    const moved = entry(
      "Assets:Broker -4 ACME {170 USD, 2026-08-01}",
      "Assets:Other 4 ACME {170 USD}",
    );
    expect(await errorsOf(`${bought}\n${moved}`)).toEqual([]);
  });

  it("keep the first date where another entry of the write moves them on", async () => {
    const on = entry(
      "Assets:Other -10 ACME {100 USD, 2026-08-01}",
      "Assets:Third 10 ACME {100 USD}",
    ).replace("2026-08-01 *", "2026-08-04 *");
    const sent = `${entry(MARCH, "Assets:Other 10 ACME {100 USD}")}\n${on}`;
    expect(await toldBy(sent)).toEqual([
      ["Assets:Other 10 ACME {100 USD, 2024-03-01}"],
      ["Assets:Third 10 ACME {100 USD, 2024-03-01}"],
    ]);
    // The reason is not said twice.
    expect((await errorsOf(sent))[1]!.message).toBe(
      "Assets:Third 10 ACME {100 USD} states no date either, and would be dated 2026-08-04: `Assets:Third 10 ACME {100 USD, 2024-03-01}`",
    );
  });

  it("are left alone in an entry that the ledger has", async () => {
    const old = `${HELD}\n${entry(MARCH, "Assets:Other 10 ACME {100 USD}")}`;
    const sale = entry(
      "Assets:Other -5 ACME {100 USD, 2026-08-01} @ 130 USD",
      "Assets:Cash 650 USD",
      "Income:Gains -150 USD",
    ).replace("2026-08-01 *", "2026-08-20 *");
    expect(await errorsOf(sale, old)).toEqual([]);
  });

  it("are no new error of an edit that keeps the posting", async () => {
    const sent = entry(MARCH, "Assets:Other 10 ACME {100 USD}");
    const before = `${HELD}\n${sent}`;
    const lines = linesOf(HELD, sent);
    const edited = (from: string, to: string) =>
      withLotErrors([], ledgerOf(before.replace(from, to)), lines, {
        ledger: ledgerOf(before),
        lines,
      });
    expect(await edited('"move"', '"moved"')).toEqual([]);
    expect(await edited("Assets:Other", "Assets:Third")).toHaveLength(1);
  });
});
