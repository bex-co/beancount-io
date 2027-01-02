import { parseLedgerFiles } from "@/foundation/rustledger";
import { markGeneratedDirective } from "@/foundation/rustledger/plugins/provenance";
import { withAddedEntryErrors } from "../entry-errors";
import { withLotErrors } from "../unnamed-lots";
import { bookedLedger } from "./booked-ledger";

// w31-routine/803: an edit or a deletion can take a purchase from under a sale
// that it leaves as it is. Beancount then books the sale as a short, and
// bean-check calls that valid. The engine cannot boot under jest, so the parse
// is a stub; `scripts/stranded-lots.ts` runs the same rule, and follows each
// message, on the live engine.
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
      ) => {
        const isPlaced = includeSourceDetails === true;
        const { directives } = bookedLedger(files["main.bean"]!, isPlaced);
        directives
          .filter((one) => "narration" in one && one.narration === "copied")
          .forEach(markGeneratedDirective);
        // The engine hands them over by day, and those of a day by line.
        return {
          directives: directives.toSorted(
            (a, b) => Number(a.date > b.date) - Number(a.date < b.date),
          ),
        };
      },
    );
});

const OPENS = `2024-01-01 open Assets:Broker
2024-01-01 open Assets:Other
2024-01-01 open Assets:None "NONE"`;
const LOT = "{100 USD, 2024-03-01}";
const entry = (date: string, name: string, ...postings: string[]) =>
  [`${date} * "${name}"`, ...postings.map((line) => `  ${line}`)].join("\n");
const buy = (
  posting = "Assets:Broker 10 ACME {100 USD}",
  date = "2024-03-01",
) => entry(date, "buy", posting, "Assets:Cash -1000 USD");
const SALE = entry(
  "2026-08-24",
  "sell",
  `Assets:Broker -5 ACME ${LOT} @ 120 USD`,
  "Assets:Cash 600 USD",
  "Income:Gains -100 USD",
);
const MOVE = entry(
  "2025-05-05",
  "transfer",
  `Assets:Broker -10 ACME ${LOT}`,
  `Assets:Other 10 ACME ${LOT}`,
);

const ledgerOf = (entries: readonly string[]) => ({
  files: { "main.bean": [OPENS, ...entries].join("\n") },
  entryPoint: "main.bean",
});
/** The lines of the entry at `index`, none where there is no such entry. */
const linesOf = (entries: readonly string[], index: number) => [
  {
    file: "main.bean",
    startLine: [OPENS, ...entries.slice(0, index)].join("\n").split("\n")
      .length,
    lineCount: entries[index]?.split("\n").length ?? 0,
  },
];

/** The errors of `entries` once the one at `index` is `written`, or deleted. */
const errorsOf = (
  entries: readonly string[],
  written: string | undefined,
  index = 0,
) => {
  const after = entries.flatMap((one, at) =>
    at === index ? (written ?? []) : one,
  );
  // A deletion names no lines, before or after.
  const linesIn = (ledger: readonly string[]) =>
    written === undefined ? [] : linesOf(ledger, index);
  return withLotErrors([], ledgerOf(after), linesIn(after), {
    ledger: ledgerOf(entries),
    lines: linesIn(entries),
  });
};
const messagesOf = async (...edit: Parameters<typeof errorsOf>) =>
  (await errorsOf(...edit)).map(({ message }) => message);
/** The errors of `entries` once `added` stands below them. */
const errorsWith = (entries: readonly string[], added: string) => {
  const after = [...entries, added];
  return withAddedEntryErrors(
    [],
    ledgerOf(after),
    linesOf(after, entries.length),
    ledgerOf(entries),
  );
};
const messagesWith = async (...add: Parameters<typeof errorsWith>) =>
  (await errorsWith(...add)).map(({ message }) => message);
const toldBy = (message: string) =>
  [...message.matchAll(/`([^`]*)`/gu)].map(([, quoted]) => quoted);

describe("an entry whose lot a write takes", () => {
  it("is an error at its posting, with the account that has the lot now", async () => {
    expect(
      await errorsOf([buy(), SALE], buy("Assets:Other 10 ACME {100 USD}")),
    ).toEqual([
      {
        code: "UNHELD_LOT",
        severity: "error",
        source: { filename: "main.bean", lineno: 8 },
        message:
          'This write takes the lot from under the entry of 2026-08-24 "sell": Assets:Broker -5 ACME {100 USD, 2024-03-01} @ 120 USD gives up what Assets:Broker would not hold then. Beancount would open a short of 5 ACME there instead. Assets:Other holds 10 ACME {100 USD, 2024-03-01}. To sell from there, send `Assets:Other -5 ACME {100 USD, 2024-03-01} @ 120 USD`. That entry has to change too: send this write with allowInvalid and correct that entry next, or delete that entry first and add it again after',
      },
    ]);
  });

  it("is told that the lot is gone where the purchase is deleted", async () => {
    expect(await messagesOf([buy(), SALE], undefined)).toEqual([
      'This write takes the lot from under the entry of 2026-08-24 "sell": Assets:Broker -5 ACME {100 USD, 2024-03-01} @ 120 USD gives up what Assets:Broker would not hold then. Beancount would open a short of 5 ACME there instead. Leave the lot as it was, or correct or delete that entry first',
    ]);
  });

  it.each([
    [
      "a later date",
      buy(undefined, "2026-09-01"),
      "Assets:Broker would take that lot in only on 2026-09-01. Leave the lot",
      [],
    ],
    [
      "another ticker",
      buy("Assets:Broker 10 ACMF {100 USD}"),
      "Assets:Broker holds 10 ACMF {100 USD, 2024-03-01}: if that is what was meant",
      [`Assets:Broker -5 ACMF ${LOT} @ 120 USD`],
    ],
    [
      "another account and cost",
      buy("Assets:Other 10 ACME {90 USD}"),
      "Assets:Other holds 10 ACME {90 USD, 2024-03-01}. Leave the lot",
      [],
    ],
  ])("says what became of a lot with %s", async (_, written, says, told) => {
    const [message, ...more] = await messagesOf([buy(), SALE], written);
    expect(more).toEqual([]);
    expect(message).toContain(says);
    expect(toldBy(message!)).toEqual(told);
  });

  it("is found where it reads as a short: it had its lot before", async () => {
    const atCost = entry(
      "2026-08-24",
      "sell",
      "Assets:Broker -5 ACME {100 USD} @ 100 USD",
      "Assets:Cash 500 USD",
    );
    const [message] = await messagesOf([buy(), atCost], undefined);
    expect(message).toContain("Assets:Broker -5 ACME {100 USD} @ 100 USD");
  });

  it("is found where an earlier sale takes the units it had", async () => {
    const first = (units: number) =>
      entry(
        "2026-08-01",
        "first",
        `Assets:Broker -${units} ACME ${LOT} @ 110 USD`,
        `Assets:Cash ${units * 110} USD`,
        "Income:Gains",
      );
    const books = [buy(), first(5), SALE];
    expect(await messagesOf(books, first(4), 1)).toEqual([]);
    const [message, ...more] = await messagesOf(books, first(10), 1);
    expect(more).toEqual([]);
    expect(message).toContain('the entry of 2026-08-24 "sell"');
    expect(message).toMatch(
      /Leave the lot as it was, or correct or delete that entry first$/u,
    );
  });

  it("is not the one below it that had none before", async () => {
    const more = SALE.replace('"sell"', '"oversold"').replaceAll(
      "-08-",
      "-09-",
    );
    const books = [buy("Assets:Broker 5 ACME {100 USD}"), SALE, more];
    expect(await messagesOf(books, undefined)).toEqual([
      expect.stringContaining('the entry of 2026-08-24 "sell"'),
    ]);
  });

  it("is told once how to go on, when there are more", async () => {
    const again = SALE.replace("2026-08-24", "2026-08-25");
    const messages = await messagesOf(
      [buy(), SALE, again],
      buy("Assets:Other 10 ACME {100 USD}"),
    );
    expect(messages).toHaveLength(2);
    expect(messages[1]).toBe(
      'This write also takes the lot from under the entry of 2026-08-25 "sell": Assets:Broker -5 ACME {100 USD, 2024-03-01} @ 120 USD gives up what Assets:Broker would not hold then. Assets:Other holds 5 ACME {100 USD, 2024-03-01}. To sell from there, send `Assets:Other -5 ACME {100 USD, 2024-03-01} @ 120 USD`',
    );
  });

  it("is a transfer to drop, where the edit has put the units there", async () => {
    const [message] = await messagesOf(
      [buy(), MOVE],
      buy("Assets:Other 10 ACME {100 USD}"),
    );
    expect(toldBy(message!)).toEqual([]);
    expect(message).toContain("so that entry has nothing to move");
    expect(message).toContain(
      "That entry has to change too: send this write with allowInvalid and delete that entry next",
    );
  });

  it("leaves no units where a transfer of it went", async () => {
    const gift = entry(
      "2026-01-01",
      "gift",
      `Assets:Broker -2 ACME ${LOT}`,
      "Expenses:Gifts",
    );
    const half = MOVE.replaceAll("10 ACME", "8 ACME");
    const messages = await messagesOf([buy(), half, gift], undefined);
    expect(messages).toHaveLength(2);
    expect(messages[1]).not.toContain("Assets:Other");
  });
});

describe("the order of a day", () => {
  const daySale = SALE.replaceAll("2024-03-01", "2026-08-24");
  const dayBuy = buy(undefined, "2026-08-24");

  it("takes the lot where the purchase comes to stand below its sale", async () => {
    const [message] = await messagesOf([SALE, buy()], dayBuy, 1);
    expect(message).toContain("takes that lot in on the same day");
    expect(message).toMatch(/Keep that entry below it$/u);
    expect(await messagesOf([buy(), SALE], dayBuy)).toEqual([]);
  });

  it("is judged by what the day brought, where the sale was above already", async () => {
    expect(await messagesOf([daySale, dayBuy], buy(), 1)).toEqual([]);
    expect(await messagesOf([daySale, dayBuy], undefined, 1)).toHaveLength(1);
  });

  it("is no matter for a short that the day covered", async () => {
    const short = entry(
      "2026-08-24",
      "short",
      "Assets:Broker -10 ACME {120 USD} @ 120 USD",
      "Assets:Cash 1200 USD",
    );
    const cover = (date: string) =>
      entry(
        date,
        "cover",
        "Assets:Broker 10 ACME {120 USD, 2026-08-24} @ 90 USD",
        "Assets:Cash -900 USD",
        "Income:Gains",
      );
    const books = [short, cover("2026-08-24")];
    expect(await messagesOf(books, cover("2026-08-25"), 1)).toEqual([]);
    expect(await messagesOf(books, undefined, 1)).toEqual([]);
  });
});

describe("what a write leaves as it was", () => {
  const elsewhere = SALE.replace("Assets:Broker", "Assets:Other");

  it.each<[string, string[], string | undefined]>([
    ["a purchase with units to spare", [buy(), buy(), SALE], undefined],
    ["a purchase that no sale needs", [buy(), elsewhere], undefined],
    ["a purchase that keeps its lot", [buy(), SALE], `${buy()}\n  note: "a"`],
    [
      "a sale that had no lot before, as another entry goes",
      [buy("Assets:Broker 10 BOND {100 USD}"), SALE],
      undefined,
    ],
    [
      "a copy that a plugin made",
      [buy(), SALE.replace('"sell"', '"copied"')],
      undefined,
    ],
    [
      "an account booked NONE",
      [
        buy("Assets:None 10 ACME {100 USD}"),
        SALE.replace("Assets:Broker", "Assets:None"),
      ],
      undefined,
    ],
    [
      "an account with an entry that booking refused",
      [buy().replace('"buy"', '"refused"'), SALE],
      buy("Assets:Other 10 ACME {100 USD}"),
    ],
  ])("%s", async (_, entries, written) => {
    expect(await messagesOf(entries, written)).toEqual([]);
  });

  it("judges the entry that is edited by what it says itself", async () => {
    // At its cost, on its own day, it reads as a short opened on purpose.
    const short = entry(
      "2026-08-24",
      "sell",
      "Assets:Other -5 ACME {100 USD} @ 100 USD",
      "Assets:Cash 500 USD",
    );
    expect(await messagesOf([buy(), SALE], short, 1)).toEqual([]);
    const [message] = await messagesOf([buy(), SALE], elsewhere, 1);
    expect(message).toContain("a lot that Assets:Other does not hold");
  });

  it("is asked of the ledger before only where a lot is missing after", async () => {
    await errorsOf([buy(), SALE], buy());
    expect(parseLedgerFiles).toHaveBeenCalledTimes(1);
  });
});

// w31-routine/805: an entry that is added with an earlier date does it too.
describe("an entry that is added above a sale by its date", () => {
  const sold = (units: number, date = "2025-05-05") =>
    entry(
      date,
      "sold",
      `Assets:Broker -${units} ACME ${LOT} @ 110 USD`,
      `Assets:Cash ${units * 110} USD`,
      "Income:Gains",
    );

  it("names the sale, and the posting for the account that has the lot", async () => {
    expect(await errorsWith([buy(), SALE], MOVE)).toEqual([
      {
        code: "UNHELD_LOT",
        severity: "error",
        source: { filename: "main.bean", lineno: 8 },
        message:
          'This write takes the lot from under the entry of 2026-08-24 "sell": Assets:Broker -5 ACME {100 USD, 2024-03-01} @ 120 USD gives up what Assets:Broker would not hold then. Beancount would open a short of 5 ACME there instead. Assets:Other holds 10 ACME {100 USD, 2024-03-01}. To sell from there, send `Assets:Other -5 ACME {100 USD, 2024-03-01} @ 120 USD`. That entry has to change too: send this write with allowInvalid and correct that entry next, or delete that entry first and add it again after',
      },
    ]);
  });

  it("may be the same sale twice, where no account has the lot then", async () => {
    expect(await messagesWith([buy(), SALE], sold(10))).toEqual([
      'This write takes the lot from under the entry of 2026-08-24 "sell": Assets:Broker -5 ACME {100 USD, 2024-03-01} @ 120 USD gives up what Assets:Broker would not hold then. Beancount would open a short of 5 ACME there instead. If both record the same, leave the new one out. Otherwise correct or delete that entry first',
    ]);
  });

  it("may be the same transfer twice, where the units are there already", async () => {
    const [message, ...more] = await messagesWith(
      [buy(), MOVE],
      MOVE.replace("2025-05-05", "2025-04-04"),
    );
    expect(more).toEqual([]);
    expect(message).toMatch(
      /so that entry has nothing to move\. If both record the same, leave the new one out\. Otherwise send this write with allowInvalid and delete that entry next$/u,
    );
  });

  it.each(["2026-08-24", "2026-09-01"])(
    "is not told that a purchase of %s brings the lot, which covers the short",
    async (date) => {
      // Booking gives it the lot of the short that it covers.
      const cover = buy(`Assets:Broker 10 ACME ${LOT}`, date);
      expect(await messagesWith([buy(), SALE, cover], sold(10))).toEqual([
        expect.stringMatching(
          /there instead\. If both record the same, leave the new one out\. /u,
        ),
      ]);
    },
  );

  it("says that a day changed its order, where the entry only moved the lines", async () => {
    // A line above it in its own file puts a purchase below the sale in another.
    const tea = entry(
      "2025-05-05",
      "tea",
      "Assets:Cash -5 USD",
      "Expenses:Food",
    );
    const daySale = SALE.replaceAll("2024-03-01", "2026-08-24");
    const day = [buy(undefined, "2026-08-24"), daySale];
    const after = [tea, ...day.toReversed()];
    const [error, ...more] = await withAddedEntryErrors(
      [],
      ledgerOf(after),
      linesOf(after, 0),
      ledgerOf(day),
    );
    expect(more).toEqual([]);
    expect(error?.message).toMatch(/Keep that entry below it$/u);
  });

  it.each([
    ["leaves the sale its units", [buy(), SALE], sold(5)],
    ["comes after the sale", [buy(), SALE], sold(5, "2026-09-01")],
    ["brings units", [buy(), SALE], buy(undefined, "2024-02-01")],
    [
      "meets a sale that had no lot before",
      [buy("Assets:Other 10 ACME {100 USD}"), SALE],
      MOVE.replaceAll("Broker", "Away")
        .replace("Assets:Other", "Assets:Broker")
        .replace("Assets:Away", "Assets:Other")
        .replace("2025-05-05", "2026-09-01"),
    ],
  ])("is written as before where it %s", async (_, entries, added) => {
    expect(await messagesWith(entries, added)).toEqual([]);
  });

  it("is judged by its own postings as well, in the words for those", async () => {
    const wrong = sold(5).replace("Assets:Broker", "Assets:Other");
    const [message, ...more] = await messagesWith([buy(), SALE], wrong);
    expect(more).toEqual([]);
    expect(message).toContain("a lot that Assets:Other does not hold");
    expect(message).not.toContain("leave the new one out");
    // It names no date, so a later purchase at its cost may be the one.
    const undated = wrong.replace(LOT, "{100 USD}");
    const late = buy("Assets:Other 10 ACME {100 USD}", "2026-09-01");
    expect(await messagesWith([buy(), SALE, late], undated)).toEqual([
      expect.stringContaining("takes that lot in only on 2026-09-01"),
    ]);
  });

  it("needs the ledger before it only where a lot is missing after", async () => {
    const unnamed = `${sold(5).replace(` ${LOT}`, "")} -50 USD`;
    expect(await messagesWith([buy(), SALE], unnamed)).toEqual([
      expect.stringContaining("names no lot"),
    ]);
    const { calls } = (parseLedgerFiles as jest.Mock).mock;
    expect(calls.length).toBeGreaterThan(0);
    for (const [files] of calls) expect(files["main.bean"]).toContain(unnamed);
  });
});
