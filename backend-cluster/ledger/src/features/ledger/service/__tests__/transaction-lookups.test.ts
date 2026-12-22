import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { markStockPerUnitFigures } from "@/foundation/rustledger/stock-per-unit";
import { LedgerDataService } from "../ledger-data-service";

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

function transaction(
  date: string,
  fields: Partial<Transaction> = {},
): Transaction {
  return {
    type: "transaction",
    date,
    flag: "*",
    tags: [],
    links: [],
    postings: [
      { account: "Assets:Cash", units: { number: "-5", currency: "USD" } },
      { account: "Expenses:Fees", units: { number: "5", currency: "USD" } },
    ],
    ...fields,
  };
}

const olderBlank = transaction("2024-02-01", { payee: "Earlier blank" });
const sameDateEarlier = transaction("2024-03-01", { payee: "Cable" });
const sameDateLater = transaction("2024-03-01", {
  payee: "Broker",
  postings: [
    {
      account: "Assets:Shares",
      units: { number: "2", currency: "HOOL" },
      price: { number: "30", currency: "USD" },
    },
    { account: "Assets:Cash", units: { number: "-60", currency: "USD" } },
  ],
});
const earlierGroceries = transaction("2024-04-01", {
  payee: "Store",
  narration: "Buying groceries",
});
const laterGroceries = transaction("2024-04-01", {
  payee: "Store",
  narration: "Buying groceries",
  tags: ["project/food", "shopping"],
  links: ["invoice-1"],
  postings: [
    { account: "Assets:Cash", units: { number: "-12", currency: "USD" } },
    { account: "Expenses:Food", units: { number: "12", currency: "USD" } },
  ],
});
const narrationOnly = transaction("2024-05-01", {
  narration: "Narration only",
});
const directives: DirectiveJson[] = [
  olderBlank,
  sameDateEarlier,
  sameDateLater,
  earlierGroceries,
  laterGroceries,
  narrationOnly,
];
const files = { "main.bean": "" };
const params = { ledgerId: "synthetic/book", userId: "synthetic-user" };
/** A posting with no price and no cost: every new field reads null. */
const plain = { price: null, priceCurrency: null, cost: null };
const loadMock = jest.mocked(loadCachedFileMapForRepo);
const parseMock = jest.mocked(parseLedgerFiles);
const client = {};
const getPublicApiClient = jest.fn().mockResolvedValue(client);

function service() {
  return new LedgerDataService({ getPublicApiClient } as never, {} as never);
}

beforeEach(() => {
  jest.clearAllMocks();
  loadMock.mockResolvedValue({
    files,
    entryPoint: "main.bean",
    sourceFiles: ["main.bean"],
    repoPaths: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
  parseMock.mockResolvedValue({
    valid: true,
    errors: [],
    options: { operating_currencies: ["USD"], title: null },
    directives,
    directiveCount: directives.length,
  });
});

describe("transaction lookups with native omitted narration", () => {
  const expectedBlank = {
    date: "2024-03-01",
    payee: "Broker",
    narration: "",
    tags: [],
    links: [],
    postings: [
      {
        account: "Assets:Shares",
        amount: "2",
        commodity: "HOOL",
        price: "30",
        priceCurrency: "USD",
        cost: null,
      },
      { ...plain, account: "Assets:Cash", amount: "-60", commodity: "USD" },
    ],
  };

  it("finds the latest blank narration, including later source order on the same date", async () => {
    await expect(
      service().getNarrationTransactions({ ...params, narration: "" }),
    ).resolves.toEqual(expectedBlank);
    expect(getPublicApiClient).toHaveBeenCalledWith(
      params.ledgerId,
      params.userId,
    );
    expect(loadMock).toHaveBeenCalledWith(
      client,
      expect.anything(),
      "synthetic",
      "book",
    );
    expect(parseMock).toHaveBeenCalledTimes(1);
    expect(parseMock).toHaveBeenCalledWith(files, "main.bean", {
      repoPaths: ["main.bean"],
    });
  });

  it("returns canonical empty narration through a matching payee lookup", async () => {
    await expect(
      service().getPayeeTransactions({ ...params, payee: "Broker" }),
    ).resolves.toEqual(expectedBlank);
  });

  it("continues to match an explicitly present empty narration", async () => {
    parseMock.mockResolvedValueOnce({
      valid: true,
      errors: [],
      options: { operating_currencies: ["USD"], title: null },
      directives: [{ ...sameDateLater, narration: "" }],
      directiveCount: 1,
    });
    await expect(
      service().getNarrationTransactions({ ...params, narration: "" }),
    ).resolves.toEqual(expectedBlank);
  });

  it("keeps nonempty narration matching and same-date later-source ordering", async () => {
    await expect(
      service().getNarrationTransactions({
        ...params,
        narration: "Buying groceries",
      }),
    ).resolves.toEqual({
      date: "2024-04-01",
      payee: "Store",
      narration: "Buying groceries",
      tags: ["project/food", "shopping"],
      links: ["invoice-1"],
      postings: [
        { ...plain, account: "Assets:Cash", amount: "-12", commodity: "USD" },
        { ...plain, account: "Expenses:Food", amount: "12", commodity: "USD" },
      ],
    });
  });

  it("preserves the selected transaction's tags and links through a payee lookup", async () => {
    await expect(
      service().getPayeeTransactions({ ...params, payee: "Store" }),
    ).resolves.toMatchObject({
      tags: ["project/food", "shopping"],
      links: ["invoice-1"],
    });
  });

  it("keeps absent payees null in a narration match", async () => {
    await expect(
      service().getNarrationTransactions({
        ...params,
        narration: "Narration only",
      }),
    ).resolves.toMatchObject({ payee: null, narration: "Narration only" });
  });

  it("does not equate an absent payee with an empty payee lookup", async () => {
    await expect(
      service().getPayeeTransactions({ ...params, payee: "" }),
    ).resolves.toBeNull();
  });

  it("returns null for genuinely unmatched narration rather than the latest blank entry", async () => {
    await expect(
      service().getNarrationTransactions({
        ...params,
        narration: "No such narration",
      }),
    ).resolves.toBeNull();
  });

  it("returns null for a genuinely unmatched payee", async () => {
    await expect(
      service().getPayeeTransactions({ ...params, payee: "No such payee" }),
    ).resolves.toBeNull();
  });
});

/**
 * w31-routine/630: the lookup is served as a template for the next entry, and
 * a template without the cost or the price's currency cannot be written back.
 * `2 VTI {50.00 EUR} @ 55.00 EUR` read `price "55.00"` and no cost, and
 * `100.00 EUR @ 1.10 USD` read `price "1.10"`. Each posting now carries the
 * journal's per-unit cost and its price's currency, as Fava's template
 * (`2 VTI {50.00 EUR, 2026-12-20} @ 55.00 EUR`) does. The stubs are what the
 * engine streams for each line.
 */
describe("a transaction lookup templates each posting's cost and price currency", () => {
  const fx = (narration: string, postings: Transaction["postings"]) =>
    transaction("2026-12-20", {
      payee: "qa-fx",
      narration,
      meta: {},
      postings,
    });
  const counter = (number: string, currency: string) => ({
    account: "Assets:Bank",
    units: { number, currency },
  });
  const exchange = fx("exchange", [
    {
      account: "Assets:Fx",
      units: { number: "100.00", currency: "EUR" },
      price: { number: "1.10", currency: "USD" },
    },
    counter("-110.00", "USD"),
  ]);
  const lot = fx("lot", [
    {
      account: "Assets:Fx",
      units: { number: "2", currency: "VTI" },
      cost: {
        number: { kind: "per_unit", value: "50.00" },
        currency: "EUR",
        date: "2026-12-20",
      },
      price: { number: "55.00", currency: "EUR" },
    },
    counter("-100.00", "EUR"),
  ]);
  // `0.7 DDD {{33.33 USD}} @@ 33.33 USD`: the engine's figures run to 29
  // digits; the journal shows stock's 47.61428571428571428571428571 for both.
  const total = fx("total", [
    {
      account: "Assets:Fx",
      units: { number: "0.7", currency: "DDD" },
      cost: {
        number: {
          kind: "per_unit_from_total",
          per_unit: "47.614285714285714285714285714",
          total: "33.33",
        },
        currency: "USD",
        date: "2026-12-20",
      },
      price: { number: "47.614285714285714285714285714", currency: "USD" },
    } as Transaction["postings"][number],
    counter("-33.33", "USD"),
  ]);
  const labelled = fx("labelled", [
    {
      account: "Assets:Fx",
      units: { number: "1", currency: "VTI" },
      cost: {
        number: { kind: "per_unit", value: "50.00" },
        currency: "EUR",
        date: "2026-01-01",
        label: "grant",
      },
    },
    counter("-50.00", "EUR"),
  ]);
  const source = [
    '2026-12-20 * "qa-fx" "total"',
    "  Assets:Fx  0.7 DDD {{33.33 USD}} @@ 33.33 USD",
    "  Assets:Bank  -33.33 USD",
    "",
  ].join("\n");

  beforeEach(() => {
    const stream: DirectiveJson[] = [exchange, lot, total, labelled];
    markStockPerUnitFigures(stream, { "main.bean": source }, "main.bean");
    parseMock.mockResolvedValue({
      valid: true,
      errors: [],
      options: { operating_currencies: ["USD"], title: null },
      directives: stream,
      directiveCount: stream.length,
    });
  });

  const first = async (narration: string) =>
    (await service().getNarrationTransactions({ ...params, narration }))
      ?.postings[0];

  it("gives a price its currency when it is not the operating one", async () => {
    await expect(first("exchange")).resolves.toEqual({
      account: "Assets:Fx",
      amount: "100.00",
      commodity: "EUR",
      price: "1.10",
      priceCurrency: "USD",
      cost: null,
    });
  });

  it("keeps a lot's per-unit cost, dated, beside its price", async () => {
    await expect(first("lot")).resolves.toEqual({
      account: "Assets:Fx",
      amount: "2",
      commodity: "VTI",
      price: "55.00",
      priceCurrency: "EUR",
      cost: {
        number: "50.00",
        currency: "EUR",
        date: "2026-12-20",
        label: null,
      },
    });
  });

  it("reads a {{total}} cost and a @@ price per unit, as the journal does", async () => {
    await expect(first("total")).resolves.toEqual({
      account: "Assets:Fx",
      amount: "0.7",
      commodity: "DDD",
      price: "47.61428571428571428571428571",
      priceCurrency: "USD",
      cost: {
        number: "47.61428571428571428571428571",
        currency: "USD",
        date: "2026-12-20",
        label: null,
      },
    });
  });

  it("keeps a lot's label, with no price", async () => {
    await expect(first("labelled")).resolves.toEqual({
      account: "Assets:Fx",
      amount: "1",
      commodity: "VTI",
      ...plain,
      cost: {
        number: "50.00",
        currency: "EUR",
        date: "2026-01-01",
        label: "grant",
      },
    });
  });

  it("leaves a posting with neither null, on the payee lookup too", async () => {
    await expect(
      service().getPayeeTransactions({ ...params, payee: "qa-fx" }),
    ).resolves.toMatchObject({
      narration: "labelled",
      postings: [
        { cost: { label: "grant" } },
        { ...plain, account: "Assets:Bank", amount: "-50.00" },
      ],
    });
  });
});
