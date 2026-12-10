import type { QueryResult } from "@rustledger/wasm";
import { LedgerShellService } from "../ledger-shell-service";

const queryLedgerFilesResult = jest.fn();
const parseLedgerFiles = jest.fn();

jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  queryLedgerFilesResult: (...args: unknown[]) =>
    queryLedgerFilesResult(...args),
  parseLedgerFiles: (...args: unknown[]) => parseLedgerFiles(...args),
}));

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(async () => ({
    files: { "main.bean": "" },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
  })),
}));

const commodity = (currency: string, meta: Record<string, string>) => ({
  type: "commodity",
  date: "2000-01-01",
  currency,
  meta,
});
const invoice = (
  narration: string,
  meta: Record<string, string>,
  postingMeta: Record<string, string>,
) => ({
  type: "transaction",
  date: "2026-10-01",
  flag: "*",
  payee: "Supplier",
  narration,
  tags: [],
  links: [],
  meta,
  postings: [
    {
      account: "Expenses:Office",
      units: { number: "5.00", currency: "USD" },
      meta: postingMeta,
    },
    { account: "Assets:Cash" },
  ],
});

/**
 * The parse, its metadata in source order as `orderMetaAsWritten` leaves it
 * (w21/778). Every commodity writes `export, name, price`, as the public
 * example ledger does. The two invoices write the same keys in opposite
 * orders, entry and posting alike.
 */
const DIRECTIVES = [
  commodity("USD", { export: "CASH", name: "US Dollar" }),
  commodity("VHT", {
    export: "NYSEARCA:VHT",
    name: "Vanguard Health Care ETF",
    price: "USD:google/NYSEARCA:VHT",
  }),
  commodity("GLD", {
    export: "NYSEARCA:GLD",
    name: "SPDR Gold Trust (ETF)",
    price: "USD:google/NYSEARCA:GLD",
  }),
  invoice(
    "Paper",
    { po: "PO-7", invoice: "INV-1" },
    { step2: "b", step1: "a" },
  ),
  invoice("Ink", { invoice: "INV-2", po: "PO-8" }, { step1: "c", step2: "d" }),
];

const service = () =>
  new LedgerShellService(
    { getPublicApiClient: jest.fn(async () => ({})) } as never,
    {} as never,
  );
const params = (query: string) => ({
  ledgerId: "open_ledger/example",
  userId: undefined,
  query,
});

/** The engine's answer, its hash-map keys in the order scripted here. */
function answer(columns: string[], rows: unknown[][]) {
  queryLedgerFilesResult.mockResolvedValue({
    columns,
    rows,
    errors: [],
  } as unknown as QueryResult);
}

async function structured(query: string) {
  return (await service().queryShell(params(query))).table!.rows;
}

async function text(query: string) {
  return (await service().queryShellText(params(query))).text;
}

beforeEach(() => {
  queryLedgerFilesResult.mockReset();
  parseLedgerFiles.mockReset();
  parseLedgerFiles.mockResolvedValue({ directives: DIRECTIVES, errors: [] });
});

// w5/1246: the engine's meta is a hash map, so the same query listed a cell's
// keys in another order on every run.
describe("BQL meta keys as the source writes them", () => {
  const COMMODITIES =
    "SELECT date, meta FROM entries WHERE type = 'commodity' ORDER BY date";

  it("lists every commodity's keys in the file's order, whatever order the engine gave", async () => {
    answer(
      ["date", "meta"],
      [
        ["2000-01-01", { name: "US Dollar", export: "CASH" }],
        [
          "2004-01-26",
          {
            price: "USD:google/NYSEARCA:VHT",
            export: "NYSEARCA:VHT",
            name: "Vanguard Health Care ETF",
          },
        ],
        [
          "2004-11-01",
          {
            name: "SPDR Gold Trust (ETF)",
            price: "USD:google/NYSEARCA:GLD",
            export: "NYSEARCA:GLD",
          },
        ],
      ],
    );
    expect((await structured(COMMODITIES)).map((row) => row[1])).toEqual([
      "export=CASH, name=US Dollar",
      "export=NYSEARCA:VHT, name=Vanguard Health Care ETF, price=USD:google/NYSEARCA:VHT",
      "export=NYSEARCA:GLD, name=SPDR Gold Trust (ETF), price=USD:google/NYSEARCA:GLD",
    ]);
    expect(await text(COMMODITIES)).toContain(
      "2004-11-01  export=NYSEARCA:GLD, name=SPDR Gold Trust (ETF), price=USD:google/NYSEARCA:GLD",
    );
  });

  it("places two entries that write the same keys in different orders by their values", async () => {
    const query =
      "SELECT narration, meta FROM entries WHERE type = 'transaction'";
    answer(
      ["narration", "meta"],
      [
        ["Paper", { invoice: "INV-1", po: "PO-7" }],
        ["Ink", { po: "PO-8", invoice: "INV-2" }],
      ],
    );
    expect(await structured(query)).toEqual([
      ["Paper", "po=PO-7, invoice=INV-1"],
      ["Ink", "invoice=INV-2, po=PO-8"],
    ]);
    expect(await text(query)).toBe(
      [
        "narration           meta         ",
        "---------  ----------------------",
        "Paper      po=PO-7, invoice=INV-1",
        "Ink        invoice=INV-2, po=PO-8",
        "",
      ].join("\n"),
    );
  });

  it("lists by name the keys of a cell no single entry writes", async () => {
    const query = "SELECT meta FROM entries";
    answer(
      ["meta"],
      [
        // These keys are written in two orders, and no entry has these values.
        [{ po: "PO-9", invoice: "INV-9" }],
        // No entry writes these keys at all.
        [{ zeta: "1", alpha: "2" }],
      ],
    );
    expect(await structured(query)).toEqual([
      ["invoice=INV-9, po=PO-9"],
      ["alpha=2, zeta=1"],
    ]);
    expect(await text(query)).toBe(
      [
        "         meta         ",
        "----------------------",
        "invoice=INV-9, po=PO-9",
        "alpha=2, zeta=1       ",
        "",
      ].join("\n"),
    );
  });

  it("reorders the postings meta text piece by piece, bare or aliased", async () => {
    answer(
      ["meta"],
      [['step1: "a", step2: "b"'], ['step2: "d", step1: "c"'], [""]],
    );
    const written = [
      ['step2: "b", step1: "a"'],
      ['step1: "c", step2: "d"'],
      [""],
    ];
    expect(await structured("SELECT meta FROM postings")).toEqual(written);
    answer(
      ["m"],
      [['step1: "a", step2: "b"'], ['step2: "d", step1: "c"'], [""]],
    );
    expect(await structured("SELECT meta AS m FROM postings")).toEqual(written);
    expect(await text("SELECT meta AS m FROM postings")).toContain(
      'step2: "b", step1: "a"',
    );
  });

  // w31-routine/435: the whole-metadata form reads the postings text too, in a
  // column named for its call or its alias, so no `meta` column check saw it.
  it("lists commodity_meta(currency)'s keys as the commodity writes them, bare or aliased", async () => {
    const hashed =
      'price: "USD:google/NYSEARCA:GLD", name: "SPDR Gold Trust (ETF)", export: "NYSEARCA:GLD"';
    const written =
      'export: "NYSEARCA:GLD", name: "SPDR Gold Trust (ETF)", price: "USD:google/NYSEARCA:GLD"';
    const where = "WHERE currency = 'GLD'";
    for (const [item, column] of [
      ["commodity_meta(currency)", "commodity_meta(currency)"],
      ["commodity_meta(currency) AS m", "m"],
      ["commodity_meta(currency) AS meta", "meta"],
      ["CURRENCY_META( currency )", "currency_meta(currency)"],
    ]) {
      const query = `SELECT DISTINCT currency, ${item} ${where}`;
      answer(["currency", column], [["GLD", hashed]]);
      expect(await structured(query)).toEqual([["GLD", written]]);
      expect(await text(query)).toContain(`GLD       ${written}`);
    }
  });

  it("leaves a commodity_meta read of one key as it is", async () => {
    // The text splits like USD's two keys, which the source writes as
    // `export, name`, so only the call's arity keeps it as it is.
    const value = 'name: "US Dollar", export: "CASH"';
    for (const [item, column] of [
      ["commodity_meta(currency, 'note')", "commodity_meta(currency, 'note')"],
      [
        "getitem(commodity_meta(currency), 'note')",
        "getitem(commodity_meta(currency), 'note')",
      ],
      ["commodity_meta(currency, 'note') AS m", "m"],
    ]) {
      answer([column], [[value]]);
      expect(await structured(`SELECT ${item}`)).toEqual([[value]]);
    }
  });

  it("leaves a string that is not the meta column as it is", async () => {
    answer(["meta"], [['step1: "a", step2: "b"']]);
    expect(await structured("SELECT narration AS meta FROM postings")).toEqual([
      ['step1: "a", step2: "b"'],
    ]);
  });

  it("lists the entry column's fields by name and its meta as written", async () => {
    answer(
      ["entry"],
      [
        [
          {
            payee: "Supplier",
            narration: "Paper",
            meta: { invoice: "INV-1", po: "PO-7" },
            date: "2026-10-01",
            flag: "*",
          },
        ],
      ],
    );
    expect(await structured("SELECT entry FROM postings LIMIT 1")).toEqual([
      [
        "date=2026-10-01, flag=*, meta=po=PO-7, invoice=INV-1, narration=Paper, payee=Supplier",
      ],
    ]);
  });

  it("reads the parse only when a cell lists keys", async () => {
    answer(
      ["narration", "meta", "amount"],
      [["Paper", { po: "PO-7" }, { number: "1.00", currency: "USD" }]],
    );
    await structured("SELECT narration, meta, amount FROM entries");
    expect(parseLedgerFiles).not.toHaveBeenCalled();
  });
});
