import type { CellValue, QueryResult } from "@rustledger/wasm";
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
    /** The text table's body rows, trailing padding removed. */
    text: text
      .split("\n")
      .slice(2, -1)
      .map((line) => line.trimEnd()),
  };
}

const usd = (number: string) => ({ number, currency: "USD" });

/**
 * w31-routine/254: stock's `only(c, x)` is an Amount, `0 c` when the inventory holds
 * none of `c`; the query path fills that zero in where the engine reads NULL
 * (`stock-only.ts`). An `only()` column is an Amount column, so it keeps the
 * zero on MCP, REST and GraphQL alike (w5/1247), where an inventory the
 * engine answers with an Amount drops it.
 */
describe("LedgerShellService only() columns", () => {
  beforeEach(() => queryLedgerFilesResult.mockReset());

  it("keeps the zero of an aliased or bare only() column", async () => {
    const result = await answer(
      "SELECT account, only('USD', units(sum(position))) AS usd, ONLY ( 'USD' , units(sum(position)) ) GROUP BY account",
      ["account", "usd", "ONLY ( 'USD' , units(sum(position)) )"],
      [
        ["Assets:Bank:Checking", usd("829.60"), usd("829.60")],
        ["Liabilities:CreditCard:Visa", usd("0"), usd("0")],
      ],
    );
    expect(result.structured).toEqual([
      ["Assets:Bank:Checking", { USD: "829.60" }, { USD: "829.60" }],
      ["Liabilities:CreditCard:Visa", { USD: "0" }, { USD: "0" }],
    ]);
    expect(result.text).toEqual([
      "Assets:Bank:Checking          829.60 USD                             829.60 USD",
      "Liabilities:CreditCard:Visa     0    USD                               0    USD",
    ]);
  });

  it("keeps a NULL NULL and drops the zero of an inventory", async () => {
    const result = await answer(
      "SELECT only(cost_currency, balance) AS b, convert(sum(position), 'USD') AS c, neg(only('USD', balance)) AS n",
      ["b", "c", "n"],
      [[null, usd("0.00"), usd("0")]],
    );
    // Stock reads convert(sum(position), 'USD') as an inventory: empty, `{}`.
    // neg() of an amount is an amount, so its zero stays (w5/1247).
    expect(result.structured).toEqual([[null, {}, { USD: "0" }]]);
  });

  it("renders NULL empty-group FROM #postings only() and preserves sibling string/int cells beside only(c, position)", async () => {
    const emptyFrom = await answer(
      "SELECT date_part('decade', max(date)), only('USD', units(sum(position))) FROM #postings WHERE account = 'Assets:DoesNotExist'",
      ["int(year(max(date)) / 10)", "only('USD', units(sum(position)))"],
      [[null, null]],
    );
    expect(emptyFrom.structured).toEqual([[null, null]]);
    expect(emptyFrom.text).toEqual([""]);

    const sibling = await answer(
      "SELECT findfirst('Slate', other_accounts) AS f, parent('Assets') AS p, cost_label AS l, date_part('isodow', date) AS d, only('USD', position) AS u FROM #postings",
      ["f", "p", "l", "d", "u"],
      [[null, "", "", 4, usd("6.12")]],
    );
    expect(sibling.structured).toEqual([[null, "", "", 4, { USD: "6.12" }]]);
    expect(sibling.text).toEqual(["         4   6.12 USD"]);
  });
});
