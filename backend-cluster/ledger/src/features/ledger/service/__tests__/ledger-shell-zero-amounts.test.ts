import type { CellValue, QueryResult } from "@rustledger/wasm";
import { amountKindOfSelectExpression } from "../bql-expression-typer";
import { LedgerShellService } from "../ledger-shell-service";

const queryLedgerFilesResult = jest.fn();

jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  queryLedgerFilesResult: (...args: unknown[]) =>
    queryLedgerFilesResult(...args),
}));

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(async () => ({
    files: { "main.beancount": "" },
    entryPoint: "main.beancount",
  })),
}));

type ShellTable = {
  table: { types: { name: string; dtype: string }[]; rows: unknown[][] };
};

function makeService() {
  const giteaClientFactory = { getPublicApiClient: jest.fn(async () => ({})) };
  return new LedgerShellService(giteaClientFactory as never, {} as never);
}

/** The engine answers `rows`; the structured rows and the text body come back. */
async function answer(query: string, columns: string[], rows: CellValue[][]) {
  queryLedgerFilesResult.mockResolvedValue({
    columns,
    rows,
    errors: [],
  } as unknown as QueryResult);
  const params = { ledgerId: "open_ledger/example", userId: undefined, query };
  const shell = (await makeService().queryShell(params)) as ShellTable;
  const { text } = await makeService().queryShellText(params);
  return {
    structured: shell.table.rows,
    text: text
      .split("\n")
      .slice(2, -1)
      .map((line) => line.trimEnd()),
  };
}

const ira = (number: string) => ({ number, currency: "IRAUSD" });
const inventory = (...numbers: string[]) => ({
  positions: numbers.map((number) => ({ units: ira(number) })),
});

/**
 * w5/1247: a zero Amount is a value. `balance … 0 IRAUSD` read an empty
 * `amount` cell in the structured result (Query page, CSV, REST, GraphQL,
 * MCP), and `units(position)` of a `0.00 IRAUSD` posting likewise, where the
 * text table and stock print `0 IRAUSD` and `0.00 IRAUSD`. An inventory that
 * nets to zero still holds nothing: `{}`, as stock prints an empty one.
 */
describe("LedgerShellService zero amounts", () => {
  beforeEach(() => queryLedgerFilesResult.mockReset());

  it("keeps a zero balance assertion's amount as written", async () => {
    const result = await answer(
      "SELECT date, account, amount FROM #balances WHERE account ~ 'PreTax401k' OR date = 2015-01-02",
      ["date", "account", "amount"],
      [
        ["2015-01-01", "Assets:US:Federal:PreTax401k", ira("0")],
        [
          "2015-01-02",
          "Assets:US:BofA:Checking",
          { number: "4841.12", currency: "USD" },
        ],
      ],
    );
    expect(result.structured).toEqual([
      ["2015-01-01", "Assets:US:Federal:PreTax401k", { IRAUSD: "0" }],
      ["2015-01-02", "Assets:US:BofA:Checking", { USD: "4841.12" }],
    ]);
    expect(result.text).toEqual([
      // Stock's bytes for the same balances (w31-routine/658).
      "2015-01-01  Assets:US:Federal:PreTax401k      0    IRAUSD",
      "2015-01-02  Assets:US:BofA:Checking        4841.12 USD",
    ]);
  });

  it("keeps the zero of an aliased amount and of its conversion", async () => {
    const result = await answer(
      "SELECT amount AS a, convert(amount, 'USD') FROM #balances",
      ["a", "convert(amount, 'USD')"],
      [[ira("0"), ira("0")]],
    );
    expect(result.structured).toEqual([[{ IRAUSD: "0" }, { IRAUSD: "0" }]]);
  });

  it("keeps the zero of every amount over a posting, bare or aliased", async () => {
    const result = await answer(
      "SELECT date, account, units(position) AS u, cost(position) AS c, weight, convert(position, 'USD') AS cv, value(position) WHERE number = 0 LIMIT 3",
      ["date", "account", "u", "c", "weight", "cv", "value(position)"],
      [
        [
          "2015-01-09",
          "Assets:US:Federal:PreTax401k",
          ira("0.00"),
          ira("0.00"),
          ira("0.00"),
          ira("0.00"),
          ira("0.00"),
        ],
      ],
    );
    const zero = { IRAUSD: "0.00" };
    expect(result.structured).toEqual([
      [
        "2015-01-09",
        "Assets:US:Federal:PreTax401k",
        zero,
        zero,
        zero,
        zero,
        zero,
      ],
    ]);
  });

  it("keeps the zero of an aggregate that picks one amount", async () => {
    const result = await answer(
      "SELECT account, first(units(position)) AS f, LAST ( units(position) ) GROUP BY account",
      ["account", "f", "LAST ( units(position) )"],
      [["Assets:US:Federal:PreTax401k", ira("0.00"), ira("0.00")]],
    );
    expect(result.structured).toEqual([
      ["Assets:US:Federal:PreTax401k", { IRAUSD: "0.00" }, { IRAUSD: "0.00" }],
    ]);
  });

  it("drops a zero-net inventory and an empty running balance", async () => {
    const result = await answer(
      "SELECT sum(units(position)) AS s, currency, last(balance) AS b WHERE account ~ 'PreTax401k' GROUP BY currency",
      ["s", "currency", "b"],
      [[inventory("1200.00", "-1200.00"), "IRAUSD", inventory()]],
    );
    expect(result.structured).toEqual([[{}, "IRAUSD", {}]]);
    expect(result.text).toEqual(["   IRAUSD"]);
  });

  it("drops the zero of a bare amount where stock reads an inventory", async () => {
    // The engine answers these stock Inventories with one Amount.
    const result = await answer(
      "SELECT convert(sum(position), 'USD') AS c, cost(sum(position)), balance, sum(position) AS amount GROUP BY account",
      ["c", "cost(sum(position))", "balance", "amount"],
      [[ira("0"), ira("0.00"), ira("0"), ira("0")]],
    );
    expect(result.structured).toEqual([[{}, {}, {}, {}]]);
  });
});

describe("amountKindOfSelectExpression", () => {
  const leaf = (name: string) =>
    ({
      amount: "Amount",
      weight: "Amount",
      position: "Position",
      balance: "Inventory",
      number: "Decimal",
    })[name] ?? "str";

  it.each([
    ["amount", "Amount"],
    ["(weight)", "Amount"],
    ["units(position)", "Amount"],
    ["COST ( position )", "Amount"],
    ["value(position, 2026-01-01)", "Amount"],
    ["convert(position, 'USD')", "Amount"],
    ["convert(amount, 'USD', 2026-01-01)", "Amount"],
    ["neg(units(position))", "Amount"],
    ["max(units(position))", "Amount"],
    ["only('USD', balance)", "Amount"],
    ["position", "Position"],
    ["filter_currency(position, 'USD')", "Position"],
    ["balance", "Inventory"],
    ["sum(units(position))", "Inventory"],
    ["sum(weight)", "Inventory"],
    ["convert(sum(position), 'USD')", "Inventory"],
    ["cost(sum(position))", "Inventory"],
    ["units(balance)", "Inventory"],
    ["last(balance)", "Inventory"],
  ])("types %s as %s", (expression, kind) => {
    expect(amountKindOfSelectExpression(expression, leaf)).toBe(kind);
  });

  it.each([
    "number",
    "payee",
    "units(amount)",
    "abs(units(position))",
    "sum(number)",
    "coalesce(units(position), weight)",
    "units(position) * 2",
    "toString(position)",
  ])("leaves %s untyped", (expression) => {
    expect(amountKindOfSelectExpression(expression, leaf)).toBeUndefined();
  });
});
