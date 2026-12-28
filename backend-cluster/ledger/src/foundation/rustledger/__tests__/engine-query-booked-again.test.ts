import type {
  BeancountError,
  DirectiveJson,
  FileMap,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * A ledger BQL cannot read as written is written out as it was booked, and the
 * engine books that copy again (w23-routine/541). The engine is stubbed
 * (WASM-free) to refuse a copy when a test says so; what the real one refuses
 * is in `scripts/kept-behaviour.ts`.
 */
type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Cost = Transaction["postings"][number]["cost"];

const per = (value: string, date?: string): Cost => ({
  number: { kind: "per_unit", value },
  currency: "USD",
  ...(date !== undefined && { date }),
});
const trade = (narration: string, units: string, cost: Cost): Transaction => ({
  type: "transaction",
  date: "2026-12-18",
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings: [
    { account: "Assets:Broker", units: { number: units, currency: "A" }, cost },
    { account: "Assets:Bank", units: { number: "1", currency: "USD" } },
  ],
});
const open = (account: string, booking?: string): DirectiveJson =>
  ({
    type: "open",
    date: "2026-01-01",
    account,
    currencies: [],
    ...(booking !== undefined && { booking }),
  }) as DirectiveJson;
const refusal = (line: number, file: string): BeancountError => ({
  code: "E4001",
  phase: "validate",
  message: "No matching lot for A",
  hint: null,
  file,
  line,
  column: 1,
  end_line: line,
  end_column: 9,
  severity: "error",
});

let mockDirectives: DirectiveJson[] = [];
let mockErrors: BeancountError[] = [];
let mockCopyErrors: (copy: string) => BeancountError[] = () => [];
const mockCopies: string[] = [];
let mockPrinted: string[][] = [];

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: FileMap) => {
        const copy = files["__plugin_transformed__.bean"];
        if (copy !== undefined) mockCopies.push(copy);
        const errors = copy === undefined ? mockErrors : mockCopyErrors(copy);
        // The parse that finds each entry's line marks the entries.
        const probe = /\b(bcio_source_probe\w*):/u.exec(
          Object.values(files).join("\n"),
        )?.[1];
        return {
          isValid: () => errors.length === 0,
          getErrors: () => errors,
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () =>
            mockDirectives.map((directive, index) => ({
              ...directive,
              ...(probe && { meta: { [probe]: String(index) } }),
            })),
          expandPads: () => ({
            directives: mockDirectives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => mockDirectives.length,
          query: (text: string) =>
            errors.length === 0
              ? {
                  columns: ["read"],
                  rows: text === "PRINT" ? mockPrinted : [[copy]],
                  errors: [],
                }
              : { columns: [], rows: [], errors: [] },
          free: () => undefined,
        };
      },
    },
  }),
}));

import {
  clearLedgerSnapshotCache,
  clearQueryLedgerCache,
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";

/** The purchase loads first, and is on a later line than the sale. The method is the stub's. */
const FILES = {
  "main.bean":
    'plugin "fava.plugins.link_documents"\ninclude "b.bean"\n2026-01-01 open Assets:Broker "AVERAGE"\n2026-01-01 open Assets:Bank\n\n2026-12-18 * "buy"\n',
  "b.bean": '2026-12-18 * "sell"\n',
};

const load = (booking: string, sold: Cost) => {
  mockDirectives = [
    open("Assets:Broker", booking),
    open("Assets:Bank"),
    trade("buy", "5", per("20.00", "2026-12-18")),
    trade("sell", "-5", sold),
  ];
};
const query = (text: string) =>
  queryLedgerFilesResultInProcess(FILES, "main.bean", text);
/** What a copy holds of each entry: a header, or the lot of a posting. */
const outline = (copy: string) =>
  copy.replace(/ +/gu, " ").match(/open .*|"(?:buy|sell)"|\{.*\}/gu);

beforeEach(() => {
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
  mockCopies.length = 0;
  mockErrors = [];
  mockCopyErrors = () => [];
  load("FIFO", per("20.00", "2026-12-18"));
});

describe("a query over a ledger written out as booked", () => {
  it("lists it by line, with no lot left to match", async () => {
    const { rows, errors } = await query("SELECT narration");
    expect(errors).toEqual([]);
    expect(outline(String(rows[0]?.[0]))).toEqual([
      'open Assets:Broker "NONE"',
      "open Assets:Bank",
      '"sell"',
      "{20.00 USD, 2026-12-18}",
      '"buy"',
      "{20.00 USD, 2026-12-18}",
    ]);
  });

  it("reads one that is refused in the order it was booked", async () => {
    load("AVERAGE", per("20.00"));
    mockCopyErrors = (copy) =>
      copy.indexOf('"sell"') < copy.indexOf('"buy"')
        ? [refusal(1, "__plugin_transformed__.bean")]
        : [];
    const { rows, errors } = await query("SELECT narration");
    expect(errors).toEqual([]);
    // The average is the engine's to take again.
    expect(outline(String(rows[0]?.[0]))).toEqual([
      'open Assets:Broker "AVERAGE"',
      "open Assets:Bank",
      '"buy"',
      "{20.00 USD, 2026-12-18}",
      '"sell"',
      "{}",
    ]);
  });

  it("answers with an error on the entry's line when both are refused", async () => {
    mockCopyErrors = (copy) => [
      refusal(
        copy.split("\n").findIndex((line) => line.includes('"buy"')) + 1,
        "__plugin_transformed__.bean",
      ),
    ];
    const { columns, rows, errors } = await query("SELECT narration");
    expect([columns, rows]).toEqual([[], []]);
    expect(errors).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(
          /^BQL cannot read this ledger, .* refused at main\.bean:6: No matching lot for A\. /u,
        ),
        severity: "error",
        file: "main.bean",
        line: 6,
      }),
    ]);
  });

  it("names the entry's line on a ledger with no plugin too", async () => {
    mockErrors = [{ ...refusal(1, "b.bean"), code: "P0001", phase: "parse" }];
    mockCopyErrors = (copy) => [
      {
        ...refusal(
          copy.split("\n").findIndex((line) => line.includes('"sell"')) + 1,
          "__plugin_transformed__.bean",
        ),
        code: "P0012",
        phase: "parse",
      },
    ];
    const files = {
      ...FILES,
      "main.bean": FILES["main.bean"].replace(/^plugin .*\n/u, ""),
    };
    for (const text of ["SELECT date", "SELECT account FROM #accounts"]) {
      const { columns, errors } = await queryLedgerFilesResultInProcess(
        files,
        "main.bean",
        text,
      );
      expect(columns).toEqual([]);
      expect(errors).toEqual([
        expect.objectContaining({ file: "b.bean", line: 1 }),
      ]);
    }
  });

  // w31-routine/666: the engine reads no price below zero, in either copy.
  it("writes a price below zero without its sign", async () => {
    const buy = mockDirectives[2] as Transaction;
    mockDirectives[2] = {
      ...buy,
      postings: [
        { ...buy.postings[0]!, price: { number: "-21.00", currency: "USD" } },
        buy.postings[1]!,
      ],
    };
    for (const text of ["SELECT price", "SELECT account FROM #accounts"]) {
      const copy = String((await query(text)).rows[0]?.[0]);
      expect(copy).toMatch(/\{20\.00 USD, 2026-12-18\} @ +21\.00 USD\n/u);
    }
  });

  it("opens each account as it states, then under NONE, for #accounts", async () => {
    const { rows } = await query("SELECT account, booking FROM #accounts");
    expect(outline(String(rows[0]?.[0]))).toEqual([
      'open Assets:Broker "FIFO"',
      'open Assets:Broker "NONE"',
      "open Assets:Bank",
      'open Assets:Bank "NONE"',
      '"sell"',
      "{20.00 USD, 2026-12-18}",
      '"buy"',
      "{20.00 USD, 2026-12-18}",
    ]);
  });

  it("prints each account with the method it states", async () => {
    const written = '2026-12-18 * "open Assets:Broker"\n  a: "NONE"\n';
    mockPrinted = [
      ['2026-01-01 open Assets:Broker  A,B "NONE"\n'],
      ["2026-01-01 open Assets:Bank\n"],
      [written],
    ];
    expect((await query("PRINT")).rows).toEqual([
      ['2026-01-01 open Assets:Broker  A,B "FIFO"\n'],
      ["2026-01-01 open Assets:Bank\n"],
      [written],
    ]);
  });
});

describe("the errors of a ledger a Fava plugin runs on", () => {
  const errorsOf = async () =>
    (await parseLedgerFilesInProcess(FILES, "main.bean")).errors.map(
      ({ code, file, line }) => [code, file, line],
    );

  it("are not those of a copy the engine refuses", async () => {
    mockCopyErrors = () => [refusal(5, "__plugin_transformed__.bean")];
    expect(await errorsOf()).toEqual([]);
  });

  it("keep a refused sale's on its line, and check the rest again", async () => {
    mockErrors = [
      { ...refusal(1, "b.bean"), message: 'No lot (2026-12-18, "sell")' },
    ];
    mockCopyErrors = (copy) =>
      copy.includes('"sell"') ? [refusal(5, "x")] : [];
    expect(await errorsOf()).toEqual([["E4001", "b.bean", 1]]);
    expect(mockCopies.at(-1)).toContain('"buy"');
  });

  // w23-routine/544: BQL's copy keeps the cost its lots are told apart by.
  it("are of a copy that weighs a total as it was booked", async () => {
    const [per_unit, total] = ["33.33333333333333333333333333", "100"];
    load("FIFO", {
      number: { kind: "per_unit_from_total", per_unit, total },
      currency: "USD",
      date: "2026-12-18",
    });
    mockDirectives[3] = {
      ...mockDirectives[3],
      postings: [
        {
          ...(mockDirectives[3] as Transaction).postings[0]!,
          units: { number: "-3", currency: "A" },
        },
      ],
    } as Transaction;
    expect(await errorsOf()).toEqual([]);
    expect(mockCopies.at(-1)).toContain("{{100 USD, 2026-12-18}}");
    mockCopies.length = 0;
    await query("SELECT narration");
    expect(mockCopies.at(-1)).toContain(`{${per_unit} USD, 2026-12-18}`);
  });

  it("keep a refusal that has no place", async () => {
    mockErrors = [{ ...refusal(1, "x"), file: null, line: null }];
    expect(await errorsOf()).toEqual([["E4001", null, null]]);
  });

  it("keep any other of a transaction that is not booked", async () => {
    mockErrors = [
      { ...refusal(1, "b.bean"), message: 'No lot (2026-12-18, "sell")' },
      { ...refusal(1, "b.bean"), code: "E1001" },
      // The copy is checked for one on a booked transaction.
      { ...refusal(6, "main.bean"), code: "E1001" },
    ];
    expect(await errorsOf()).toEqual([
      ["E4001", "b.bean", 1],
      ["E1001", "b.bean", 1],
    ]);
  });
});
