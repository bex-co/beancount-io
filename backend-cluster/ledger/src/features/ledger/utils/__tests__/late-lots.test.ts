import { parseLedgerFiles } from "@/foundation/rustledger";
import { withLotErrors } from "../unnamed-lots";
import { bookedLedger } from "./booked-ledger";

// A lot dated after the entry that buys it cannot happen: its date is the
// day its units were acquired, so it is almost always a mistyped year.
// `bea` refuses such a posting in the entries it writes (w1/549:
// `late_lots`); the hosted writes did not, and the sale of that lot then
// has no holding period to count. The engine cannot boot under jest, so
// the parse is a stub; `scripts/late-lots.ts` runs the same rule, and
// sends each correction back, on the live engine.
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
  Assets:Cash -3000 USD`;
// A hand edit the write path refuses: the lot is dated after its purchase.
const HAND_LATE = `${HELD}
2025-06-01 * "Buy"
  Assets:Broker 2 ACME {100 USD, 2026-06-01}
  Assets:Cash -200 USD`;

const entry = (date: string, ...postings: string[]) =>
  [`${date} * "trade"`, ...postings.map((line) => `  ${line}`)].join("\n");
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

const toldBy = async (written: string, held?: string) =>
  (await errorsOf(written, held)).map(({ message }) =>
    [...message.matchAll(/`([^`]*)`/gu)]
      .map(([, quoted]) => quoted!)
      .filter((quoted) => quoted.includes(" ")),
  );

describe("a lot dated after the entry that buys it", () => {
  it("is refused with both dates and both ways to send it", async () => {
    const written = entry(
      "2025-06-01",
      "Assets:Broker 2 ACME {100 USD, 2026-06-01}",
      "Assets:Cash -200 USD",
    );
    expect(await errorsOf(written)).toEqual([
      {
        code: "LATE_LOT",
        severity: "error",
        source: {
          filename: "main.bean",
          lineno: HELD.split("\n").length + 2,
        },
        message:
          "Assets:Broker 2 ACME {100 USD, 2026-06-01} opens a lot dated 2026-06-01, after the entry's date 2025-06-01. A lot's date is the day its units were acquired, so a sale before 2026-06-01 could not count the time held from it. Drop the lot's date so booking dates it 2025-06-01: `Assets:Broker 2 ACME {100 USD}`, or date the entry 2026-06-01",
      },
    ]);
  });

  it("says either for the next one, and adds to where the lot is held", async () => {
    const written = entry(
      "2025-08-01",
      "Assets:Broker 1 ACME {100 USD, 2026-06-01}",
      "Assets:Broker 1 BETA {10 USD, 2026-06-01}",
      "Assets:Cash -110 USD",
    );
    expect(await toldBy(written, HAND_LATE)).toEqual([
      ["Assets:Broker 1 ACME {100 USD}"],
      ["Assets:Broker 1 BETA {10 USD}"],
    ]);
    const [first, second] = await errorsOf(written, HAND_LATE);
    expect(first!.message).toContain(
      "Assets:Broker 1 ACME {100 USD, 2026-06-01} adds to a lot dated 2026-06-01",
    );
    expect(second!.message).toBe(
      "Assets:Broker 1 BETA {10 USD, 2026-06-01} opens a lot dated 2026-06-01 either, after the entry's date 2025-08-01: `Assets:Broker 1 BETA {10 USD}`",
    );
  });

  it.each<[name: string, sent: string[]]>([
    [
      "a lot dated on the day of its entry",
      ["Assets:Broker 2 ACME {100 USD, 2025-06-01}", "Assets:Cash -200 USD"],
    ],
    [
      "a transfer-in lot dated before its entry",
      ["Assets:Broker 2 ACME {100 USD, 2020-01-15}", "Assets:Cash -200 USD"],
    ],
    [
      "a lot booking dates on the day of its entry",
      ["Assets:Broker 2 ACME {100 USD}", "Assets:Cash -200 USD"],
    ],
    [
      "a sale that selects the lot by its date, whatever that date is",
      [
        "Assets:Broker -1 ACME {100 USD, 2026-06-01} @ 120 USD",
        "Assets:Cash 120 USD",
        "Income:Gains",
      ],
    ],
    [
      "a move of the lot, which keeps its date, whatever that date is",
      [
        "Assets:Broker -2 ACME {100 USD, 2026-06-01}",
        "Assets:Other 2 ACME {100 USD, 2026-06-01}",
      ],
    ],
    [
      "a split of the lot, which keeps its date, whatever that date is",
      [
        "Assets:Broker -2 ACME {100 USD, 2026-06-01}",
        "Assets:Broker 4 ACME {50 USD, 2026-06-01}",
      ],
    ],
    [
      "a late lot into an account booked NONE",
      ["Assets:None 2 ACME {100 USD, 2026-06-01}", "Assets:Cash -200 USD"],
    ],
    [
      "a late lot into an account booked AVERAGE, whose units have no date",
      ["Assets:Average 2 ACME {100 USD, 2026-06-01}", "Assets:Cash -200 USD"],
    ],
  ])("writes %s as before", async (_name, sent) => {
    const held = sent[0]!.startsWith("Assets:Broker -") ? HAND_LATE : HELD;
    expect(await errorsOf(entry("2025-07-01", ...sent), held)).toEqual([]);
  });

  it("gives the date of the lot, where the entry moves it", async () => {
    // With the date dropped, it would be refused as an undated move.
    const moved = entry(
      "2025-07-01",
      "Assets:Broker -2 ACME {100 USD, 2024-03-01}",
      "Assets:Other 2 ACME {100 USD, 2034-03-01}",
    );
    const [error, ...more] = await errorsOf(moved);
    expect(more).toEqual([]);
    expect(error!.code).toBe("LATE_LOT");
    expect(error!.message).toMatch(
      /The entry moves units that keep the date of their lot: `Assets:Other 2 ACME \{100 USD, 2024-03-01\}`$/u,
    );
  });

  it("is left alone in an entry that the ledger has", async () => {
    const written = entry(
      "2025-07-01",
      "Assets:Cash 1 USD",
      "Equity:Opening -1 USD",
    );
    expect(await errorsOf(written, HAND_LATE)).toEqual([]);
  });

  it("judges the postings of an entry in their order", async () => {
    // Bought and sold in one entry: the purchase opens the late lot, the
    // sale reduces what it just took in.
    const bought = entry(
      "2025-06-01",
      "Assets:Broker 2 ACME {100 USD, 2026-06-01}",
      "Assets:Broker -2 ACME {100 USD, 2026-06-01} @ 120 USD",
      "Assets:Cash 40 USD",
      "Income:Gains",
    );
    expect(await errorsOf(bought)).toHaveLength(1);
    expect((await errorsOf(bought))[0]!.message).toContain("opens a lot dated");
    // Sold and bought back in one entry: the buy-back opens it again.
    const resold = entry(
      "2025-06-01",
      "Assets:Broker -2 ACME {100 USD, 2024-03-01} @ 120 USD",
      "Assets:Broker 2 ACME {100 USD, 2026-06-01}",
      "Assets:Cash -40 USD",
      "Income:Gains",
    );
    expect(await errorsOf(resold)).toHaveLength(1);
    expect((await errorsOf(resold))[0]!.message).toContain("opens a lot dated");
  });

  it("are no new error of an edit that keeps the posting", async () => {
    const sent = entry(
      "2025-06-01",
      "Assets:Broker 2 ACME {100 USD, 2026-06-01}",
      "Assets:Cash -200 USD",
    );
    const before = `${HELD}\n${sent}`;
    const lines = linesOf(HELD, sent);
    const edited = (from: string, to: string) =>
      withLotErrors([], ledgerOf(before.replace(from, to)), lines, {
        ledger: ledgerOf(before),
        lines,
      });
    expect(await edited('"trade"', '"traded"')).toEqual([]);
    expect(
      await edited(
        "Assets:Broker 2 ACME {100 USD, 2026-06-01}",
        "Assets:Other 2 ACME {100 USD, 2026-06-01}",
      ),
    ).toHaveLength(1);
  });
});
