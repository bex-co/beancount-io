import type { DirectiveJson } from "@rustledger/wasm";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { withAddedEntryErrors, withEntryErrors } from "../entry-errors";
import { bookedLedger } from "./booked-ledger";

// w31-routine/811: Beancount parses any price, and no check of it looks at the
// value, so one turned round or below zero revalued what a ledger holds and was
// called valid. The engine cannot boot under jest, so the parse is a stub;
// `scripts/stated-prices.ts` runs the same rule on the live engine.
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

/** What a plugin adds to the ledger, which has no line of its own. */
let generated: DirectiveJson[] = [];

beforeEach(() => {
  generated = [];
  (parseLedgerFiles as jest.Mock)
    .mockReset()
    .mockImplementation(
      async (
        files: Record<string, string>,
        _entryPoint: string,
        { includeSourceDetails }: { includeSourceDetails?: boolean },
      ) => ({
        directives: [
          ...Object.entries(files).flatMap(
            ([name, text]) =>
              bookedLedger(text, includeSourceDetails === true, name)
                .directives,
          ),
          ...generated,
        ],
      }),
    );
});

const OPEN = "2024-01-01 open Assets:Bank";
const EUR = "2026-12-28 price EUR 1.17 USD";
const TURNED = "2026-12-28 price USD 1.17 EUR";

const ledgerOf = (text: string, more: Record<string, string> = {}) => ({
  files: { "main.bean": text, ...more },
  entryPoint: "main.bean",
});
const linesOf = (above: string, text: string) => [
  {
    file: "main.bean",
    startLine: above.split("\n").length - 1,
    lineCount: text.split("\n").length,
  },
];
/** The errors of `sent` added below `held`, each line an entry. */
const errorsOf = (held: readonly string[], ...sent: readonly string[]) => {
  const above = `${[OPEN, ...held].join("\n")}\n`;
  const text = sent.join("\n");
  return withAddedEntryErrors(
    [],
    ledgerOf(above + text),
    linesOf(above, text),
    ledgerOf(above),
  );
};
const messagesOf = async (...args: Parameters<typeof errorsOf>) =>
  (await errorsOf(...args)).map(({ message }) => message);
/** The entry that a message gives to write. */
const formOf = (message: string) => /`(\d{4}[^`]*)`/u.exec(message)?.[1];

describe("a price that is refused", () => {
  it("is one the wrong way round, beside the line that it disagrees with", async () => {
    expect(await errorsOf([EUR], TURNED)).toEqual([
      {
        code: "PRICE_CONFLICT",
        severity: "error",
        source: { filename: "main.bean", lineno: 3 },
        message:
          "`price USD 1.17 EUR` makes EUR 0.854701 USD, not the 1.17 USD that EUR already has on 2026-12-28 (main.bean:2). Beancount would use only one of the two for that day. If this price is the wrong way round, it is the one of that line, and not needed. If that line is the wrong way round, correct that line to `2026-12-28 price USD 1.17 EUR` instead",
      },
    ]);
  });

  it("is one below zero, with the same price above it", async () => {
    expect(await errorsOf([], "2026-12-29 price FUND -310.50 USD")).toEqual([
      {
        code: "NEGATIVE_PRICE",
        severity: "error",
        source: { filename: "main.bean", lineno: 2 },
        message:
          "FUND is priced at -310.50 USD, below zero, so what is held of it would count as a debt. If the sign is a slip, write `2026-12-29 price FUND 310.50 USD`",
      },
    ]);
  });

  it("is one of a currency in itself", async () => {
    expect(await errorsOf([], "2026-12-29 price USD 1.17 USD")).toEqual([
      {
        code: "SELF_PRICED",
        severity: "error",
        source: { filename: "main.bean", lineno: 2 },
        message:
          "USD is priced in its own currency, as 1.17 USD, which values nothing. Name the other currency in place of one of the two",
      },
    ]);
  });

  it.each<[string, held: string, sent: string, form: string, says: string]>([
    [
      "another value",
      EUR,
      "2026-12-28 price EUR 1.71 USD",
      "2026-12-28 price EUR 1.71 USD",
      "is not the 1.17 USD that EUR already has",
    ],
    [
      "the same value with more decimals",
      EUR,
      "2026-12-28 price EUR 1.1702 USD",
      "2026-12-28 price EUR 1.1702 USD",
      "If that line is right, this price is not needed",
    ],
    [
      "another value the other way round",
      EUR,
      "2026-12-28 price USD 1.18 EUR",
      "2026-12-28 price USD 1.18 EUR",
      "makes EUR 0.847458 USD, not the 1.17 USD",
    ],
    [
      "another rate less than 1 % above it",
      EUR,
      "2026-12-28 price USD 0.8480 EUR",
      "2026-12-28 price USD 0.8480 EUR",
      "makes EUR 1.17925 USD, not the 1.17 USD",
    ],
    [
      "another rate less than 1 % below it",
      EUR,
      "2026-12-28 price USD 0.8600 EUR",
      "2026-12-28 price USD 0.8600 EUR",
      "makes EUR 1.16279 USD, not the 1.17 USD",
    ],
    [
      "nothing, where it is rounded to that",
      "2026-12-28 price USD 1400 KRW",
      "2026-12-28 price KRW 0.00 USD",
      "2026-12-28 price KRW 0.000714286 USD",
      "This price has too few decimals",
    ],
    [
      "nothing, beside a value",
      EUR,
      "2026-12-28 price USD 0 EUR",
      "2026-12-28 price USD 0 EUR",
      "`price USD 0 EUR` is not the 1.17 USD",
    ],
    [
      "too few decimals",
      "2026-12-28 price EUR 1.90 USD",
      "2026-12-28 price USD 1 EUR",
      "2026-12-28 price USD 0.526316 EUR",
      "This price has too few decimals",
    ],
    [
      "a value beside one with too few decimals",
      "2026-12-28 price USD 1 EUR",
      "2026-12-28 price EUR 1.90 USD",
      "2026-12-28 price USD 0.526316 EUR",
      "That line has too few decimals",
    ],
  ])(
    "is one with %s, with what to write",
    async (_, held, sent, form, says) => {
      const messages = await messagesOf([held], sent);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain(says);
      expect(formOf(messages[0]!)).toBe(form);
    },
  );

  it("is told the price of its own direction, where the day has both", async () => {
    const both = ["2026-12-28 price USD 0.8547 EUR", EUR];
    const [message] = await messagesOf(both, EUR.replace("1.17", "1.71"));
    expect(message).toContain("is not the 1.17 USD that EUR already has");
    expect(message).toContain("(main.bean:3)");
  });

  it("is the later of two in one call, which has no line yet", async () => {
    const two = "2026-12-28 price EUR 1.71 USD";
    expect(await errorsOf([], EUR, two, EUR, two)).toMatchObject([
      {
        source: { lineno: 3 },
        message:
          "`price EUR 1.71 USD` is not the 1.17 USD that this write also gives EUR on 2026-12-28. Beancount would use only one of the two for that day. Send the right one alone",
      },
      {
        source: { lineno: 5 },
        message:
          "`price EUR 1.71 USD` is not the 1.17 USD that this write also gives EUR on 2026-12-28",
      },
    ]);
  });

  it("explains each kind once in a call", async () => {
    const messages = await messagesOf(
      [EUR, "2026-12-29 price EUR 1.18 USD"],
      TURNED,
      "2026-12-29 price USD 1.18 EUR",
      "2026-12-30 price GBP -1.30 USD",
      "2026-12-30 price CHF -1.20 USD",
    );
    expect(messages.map((message) => formOf(message) !== undefined)).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect(messages[1]).toMatch(/on 2026-12-29 \(main\.bean:3\)$/u);
  });

  it("names the line of the file as it stands, below an include that is added", async () => {
    const above = `${[OPEN, "2026-12-27 price EUR 1.16 USD", EUR].join("\n")}\n`;
    const now = `include "2026.bean"\n${above}`;
    const text = "2026-12-28 price EUR 1.71 USD";
    const errors = await withAddedEntryErrors(
      [],
      ledgerOf(now, { "2026.bean": text }),
      [{ file: "2026.bean", startLine: 0, lineCount: 1 }],
      ledgerOf(above),
    );
    expect(errors).toMatchObject([{ source: { filename: "2026.bean" } }]);
    expect(errors[0]!.message).toContain("(main.bean:3)");

    // A file that the write is the first to include has its lines in it alone.
    const first = await withAddedEntryErrors(
      [],
      ledgerOf(text, { "old.bean": EUR }),
      [{ file: "main.bean", startLine: 0, lineCount: 1 }],
      ledgerOf(""),
    );
    expect(first[0]!.message).toContain("(old.bean:1)");
  });
});

describe("a price that is written", () => {
  it.each<[string, held: string[], sent: string[]]>([
    ["the first of a day", ["2026-12-27 price EUR 1.17 USD"], [EUR]],
    [
      "a split, a crash and a currency reform",
      [
        "2026-12-27 price ACME 1200.00 USD",
        "2026-12-27 price COIN 80.10 USD",
        "2026-12-27 price LIRA 0.0000006 USD",
      ],
      [
        "2026-12-28 price ACME 60.00 USD",
        "2026-12-28 price COIN 0.0001 USD",
        "2026-12-28 price LIRA 0.60 USD",
      ],
    ],
    ["nothing, for a share that is delisted", [], ["2026-12-28 price X 0 USD"]],
    ["nothing with a minus sign", [], ["2026-12-28 price X -0.00 USD"]],
    ["the same again", [EUR], ["2026-12-28 price EUR 1.170 USD"]],
    ["the same twice in a call", [], [EUR, EUR]],
    ["the other direction", [EUR], ["2026-12-28 price USD 0.8547 EUR"]],
    ["both directions in a call", [], [EUR, "2026-12-28 price USD 0.85 EUR"]],
    [
      "the other direction, which turned round is the next decimal",
      ["2026-12-28 price EUR 1.1753 USD"],
      ["2026-12-28 price USD 0.8508 EUR"],
    ],
    [
      "a yen, with two digits",
      ["2026-12-28 price USD 150 JPY"],
      ["2026-12-28 price JPY 0.0067 USD"],
    ],
    ["another currency's", [EUR], ["2026-12-28 price EUR 0.84 GBP"]],
    [
      "what one of two prices that disagree says",
      [EUR, "2026-12-28 price EUR 1.71 USD"],
      [EUR],
    ],
  ])("is %s", async (_, held, sent) => {
    expect(await errorsOf(held, ...sent)).toEqual([]);
  });

  it("is a ledger's own beside what a plugin makes of a trade", async () => {
    generated = bookedLedger("2026-12-28 price EUR 1.19 USD", false).directives;
    expect(await errorsOf([], EUR)).toEqual([]);
  });

  it("is a ledger's own beside one of a managed feed", async () => {
    const feed = { "https:/prices/EUR-USD": "2026-12-28 price EUR 1.19 USD" };
    const of = (text: string, repoPaths: string[]) => ({
      ...ledgerOf(text, feed),
      repoPaths,
    });
    const withPaths = (repoPaths: string[]) =>
      withEntryErrors(
        [],
        of(`${OPEN}\n${EUR}`, repoPaths),
        linesOf(`${OPEN}\n`, EUR),
      );
    expect(await withPaths(["main.bean"])).toEqual([]);
    expect(await withPaths(["main.bean", ...Object.keys(feed)])).toHaveLength(
      1,
    );
  });

  it("with no parse that places each entry, where its day agrees", async () => {
    const year = Array.from(
      { length: 300 },
      (_, day) =>
        `2026-${String(Math.floor(day / 28) + 1).padStart(2, "0")}-${String((day % 28) + 1).padStart(2, "0")} price EUR 1.${100 + day} USD`,
    );
    const wrong = [
      "2025-12-28 price EUR 1.17 USD",
      "2025-12-28 price X -1 USD",
    ];
    expect(
      await errorsOf([...wrong, "2025-12-28 price USD 1.17 EUR"], ...year),
    ).toEqual([]);
    const placed = (parseLedgerFiles as jest.Mock).mock.calls.filter(
      ([, , options]) => options.includeSourceDetails,
    );
    expect(placed).toEqual([]);
  });

  it("with no parse at all, where no entry is a price", async () => {
    const entry = '2026-12-28 * "price"\n  Assets:Bank 1.00 USD\n  Equity:O';
    await errorsOf([TURNED, EUR], "2026-12-28 open Assets:Price");
    await errorsOf([TURNED, EUR], ...entry.split("\n").slice(0, 1));
    expect(parseLedgerFiles).not.toHaveBeenCalled();
  });
});

describe("an edit of a price", () => {
  const edited = (was: string, now: string, others: readonly string[] = []) => {
    const above = `${[OPEN, ...others].join("\n")}\n`;
    return withEntryErrors([], ledgerOf(above + now), linesOf(above, now), {
      ledger: ledgerOf(above + was),
      lines: linesOf(above, was),
    });
  };
  const WRONG = "2026-12-28 price EUR 1.71 USD";

  it.each<[string, was: string, now: string, others: string[]]>([
    ["corrects one of two that disagree", WRONG, EUR, [EUR]],
    [
      "turns one of two round",
      TURNED,
      "2026-12-28 price USD 0.8547 EUR",
      [EUR],
    ],
    [
      "corrects one of two wrong lines beside the right one",
      WRONG,
      EUR,
      [EUR, WRONG],
    ],
    [
      "keeps what it had, with a source",
      WRONG,
      `${WRONG}\n  source: "x"`,
      [EUR],
    ],
    ["corrects the only one of its day", WRONG, EUR, []],
    [
      "keeps a price below zero on another day",
      "2026-12-27 price X -5 USD",
      "2026-12-28 price X -5 USD",
      [],
    ],
  ])("is taken where it %s", async (_, was, now, others) => {
    expect(await edited(was, now, others)).toEqual([]);
  });

  it.each<[string, was: string, now: string, others: string[]]>([
    ["brings another wrong one", WRONG, WRONG.replace("1.71", "1.72"), [EUR]],
    [
      "moves it to a day that has one",
      "2026-12-27 price EUR 1.71 USD",
      WRONG,
      [EUR],
    ],
    [
      "moves it from one day that has another to the next",
      "2026-12-27 price EUR 1.71 USD",
      WRONG,
      [EUR, "2026-12-27 price EUR 1.16 USD"],
    ],
  ])(
    "is refused where it %s, and says to delete the other line first",
    async (_, was, now, others) => {
      const errors = await edited(was, now, others);
      expect(errors).toMatchObject([{ code: "PRICE_CONFLICT" }]);
      expect(errors[0]!.message).toContain(
        "(main.bean:2). Beancount would use only one of the two for that day. If this price is right, delete that line first",
      );
    },
  );

  it("names a line below it where the file has it now", async () => {
    const was = "2026-12-27 price EUR 1.71 USD";
    const now = `${WRONG}\n  source: "x"`;
    const errors = await withEntryErrors(
      [],
      ledgerOf(`${OPEN}\n${now}\n${EUR}`),
      linesOf(`${OPEN}\n`, now),
      {
        ledger: ledgerOf(`${OPEN}\n${was}\n${EUR}`),
        lines: linesOf(`${OPEN}\n`, was),
      },
    );
    expect(errors[0]!.message).toContain("(main.bean:3)");
  });
});
