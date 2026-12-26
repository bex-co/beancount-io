import type {
  BeancountError,
  DirectiveJson,
  FileMap,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * The engine books one day file by file, so a sale loaded before its purchase
 * is refused. Such a ledger is booked again with the day by line, and no other
 * ledger pays for a second run. The engine is stubbed (WASM-free): each test
 * says what the two runs list and refuse. What the real engine makes of such
 * ledgers is in `scripts/kept-behaviour.ts`.
 */
const LINE_ORDER = "\0line-order";

const trade = (
  narration: string,
  { account = "Assets:Broker", date = "2026-12-18", cost = true } = {},
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings: [
    {
      account,
      units: { number: "1", currency: "ACME" },
      ...(cost ? { cost: {} } : {}),
    },
    { account: "Assets:Bank", units: { number: "-20.00", currency: "USD" } },
  ],
});
const refused = (file: string, line: number, message = "refused") =>
  ({
    code: "E4002",
    phase: "validate",
    message,
    file,
    line,
    severity: "error",
  }) as BeancountError;

/** A transaction as text, for its place: three lines. */
const text = (narration: string, date = "2026-12-18") =>
  `${date} * "${narration}"\n  Assets:Broker  1 ACME {}\n  Assets:Bank\n`;

type Run = { directives: DirectiveJson[]; errors: BeancountError[] };
let mockBook: Run[] = [];
const mockRuns: FileMap[] = [];

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: FileMap) => {
        const { directives, errors } = mockBook[mockRuns.length]!;
        mockRuns.push(files);
        return {
          isValid: () => errors.length === 0,
          getErrors: () => errors,
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          expandPads: () => ({
            directives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => directives.length,
          free: () => undefined,
        };
      },
    },
  }),
}));

import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";

/** The sale is on line 3 of the entry point, the purchase on line 1 of its include. */
const TWO_FILES: FileMap = {
  "main.bean": `include "buys.bean"\n\n${text("sell")}`,
  "buys.bean": text("buy"),
};
const [SELL, BUY] = [trade("sell"), trade("buy")];

/** The engine's runs, the entries read, and the errors with their places. */
async function parse(files: FileMap, ...book: Run[]) {
  clearLedgerSnapshotCache();
  mockRuns.length = 0;
  mockBook = book;
  const { directives, errors } = await parseLedgerFilesInProcess(
    files,
    "main.bean",
  );
  return {
    runs: mockRuns.length,
    entries: directives.map((entry) =>
      entry.type === "transaction" ? entry.narration : entry.type,
    ),
    errors: errors.map(
      ({ file, line, message }) => `${file}:${line} ${message}`,
    ),
  };
}

describe("a day two files trade one account on", () => {
  const first = { directives: [SELL, BUY], errors: [refused("main.bean", 3)] };

  it("is booked again by line when a trade of it is refused", async () => {
    expect(
      await parse(TWO_FILES, first, { directives: [BUY, SELL], errors: [] }),
    ).toEqual({ runs: 2, entries: ["buy", "sell"], errors: [] });
    // Every other line keeps its place.
    expect(mockRuns[1]).toEqual({
      "main.bean": `include "buys.bean"\n\n\n\n\n\ninclude "/${LINE_ORDER}"\n`,
      "buys.bean": "\n\n\n",
      [LINE_ORDER]: `${text("buy")}${text("sell")}`.trimEnd(),
    });
  });

  it("keeps the tags and metadata pushed on a trade in its file", async () => {
    await parse(
      {
        ...TWO_FILES,
        "buys.bean": `pushtag #a\npushmeta place: "NYC"\n${text("buy")}poptag #a\n`,
      },
      first,
      { directives: [BUY, SELL], errors: [] },
    );
    // The sale, on line 3 too, is loaded first.
    expect(mockRuns[1]![LINE_ORDER]).toBe(
      `${text("sell")}pushtag #a\npushmeta place: "NYC"\n${text("buy")}popmeta place:\npoptag #a`,
    );
  });

  it("keeps the first booking, and its errors, when the second refuses as much", async () => {
    const same = { runs: 2, entries: ["buy", "sell"] };
    expect(
      await parse(TWO_FILES, first, {
        directives: [BUY, SELL],
        errors: [refused(LINE_ORDER, 4, "other words")],
      }),
    ).toEqual({ ...same, errors: ["main.bean:3 refused"] });
    expect(
      await parse(TWO_FILES, first, {
        directives: [BUY, SELL],
        errors: [refused(LINE_ORDER, 1), refused(LINE_ORDER, 4)],
      }),
    ).toEqual({ ...same, errors: ["main.bean:3 refused"] });
  });

  it("reports a later sale of more than is left, on its line as written", async () => {
    const files = {
      ...TWO_FILES,
      "main.bean": `${TWO_FILES["main.bean"]}\n${text("rest", "2026-12-20")}`,
    };
    const rest = trade("rest", { date: "2026-12-20" });
    expect(
      await parse(
        files,
        { directives: [SELL, BUY, rest], errors: first.errors },
        { directives: [BUY, SELL, rest], errors: [refused("main.bean", 7)] },
      ),
    ).toEqual({
      runs: 2,
      entries: ["buy", "sell", "rest"],
      errors: ["main.bean:7 refused"],
    });
  });

  it("puts an error in a moved trade on its line as written", async () => {
    const warned = { ...refused(LINE_ORDER, 5, "no price"), code: "E9999" };
    expect(
      (
        await parse(TWO_FILES, first, {
          directives: [BUY, SELL],
          errors: [warned],
        })
      ).errors,
    ).toEqual(["main.bean:4 no price"]);
  });

  it("keeps the first booking when the second lost an entry", async () => {
    expect(
      await parse(TWO_FILES, first, { directives: [], errors: [] }),
    ).toEqual({
      runs: 2,
      entries: ["buy", "sell"],
      errors: ["main.bean:3 refused"],
    });
  });
});

describe("any other ledger is parsed once", () => {
  const error = [refused("main.bean", 3)];

  it("with no transaction refused", async () => {
    const book = { directives: [SELL, BUY], errors: [] };
    expect((await parse(TWO_FILES, book)).runs).toBe(1);
  });

  it("with a trade refused whose day is in one file", async () => {
    const files = { "main.bean": `\n\n${text("sell")}${text("buy")}` };
    const book = { directives: [SELL, BUY], errors: error };
    expect((await parse(files, book)).runs).toBe(1);
  });

  it.each([
    ["another account", { account: "Assets:Fund" }],
    ["no lots", { cost: false }],
  ])("with %s in the other file", async (_, other) => {
    const book = { directives: [SELL, trade("buy", other)], errors: error };
    expect((await parse(TWO_FILES, book)).runs).toBe(1);
  });

  it("with another day in the other file", async () => {
    const buy = trade("buy", { date: "2026-12-17" });
    const files = { ...TWO_FILES, "buys.bean": text("buy", "2026-12-17") };
    const book = { directives: [buy, SELL], errors: error };
    expect((await parse(files, book)).runs).toBe(1);
  });
});
