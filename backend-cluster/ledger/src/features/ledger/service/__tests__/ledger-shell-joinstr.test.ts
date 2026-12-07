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
    types: shell.table.types,
    structured: shell.table.rows,
    /** The text table's body rows, trailing padding removed. */
    text: text
      .split("\n")
      .slice(2, -1)
      .map((line) => line.trimEnd()),
  };
}

const ENGINE_JOINED =
  "Assets:Bank:Savings, Assets:Cash, Equity:Opening-Balances";
const STOCK_JOINED = "Assets:Bank:Savings,Assets:Cash,Equity:Opening-Balances";
const MEMBERS = [
  "Assets:Bank:Savings",
  "Assets:Cash",
  "Equity:Opening-Balances",
];

/**
 * w31-routine/197: the engine's `joinstr` joins with `", "`, where stock beanquery and
 * `bea` join with `","`. MCP, REST and GraphQL all read these two renderers,
 * so both answer stock's text.
 */
describe("LedgerShellService joinstr separator", () => {
  beforeEach(() => queryLedgerFilesResult.mockReset());

  it("joins an aliased joinstr with a comma and leaves the set column alone", async () => {
    const result = await answer(
      "SELECT date, joinstr(other_accounts) AS o, other_accounts AS s WHERE account = 'Assets:Bank:Checking' AND date = 2026-01-01",
      ["date", "o", "s"],
      [["2026-01-01", ENGINE_JOINED, MEMBERS]],
    );
    expect(result.structured).toEqual([
      ["2026-01-01", STOCK_JOINED, MEMBERS.join("  ")],
    ]);
    expect(result.types.map((type) => type.dtype)).toEqual([
      "date",
      "str",
      "set",
    ]);
    expect(result.text).toEqual([
      `2026-01-01  ${STOCK_JOINED}  ${MEMBERS.join("  ")}`,
    ]);
  });

  it("joins unaliased, DISTINCT and any-case calls over every set column", async () => {
    const result = await answer(
      "SELECT DISTINCT joinstr(other_accounts), JOINSTR( Tags ), joinstr(links) FROM postings",
      ["joinstr(other_accounts)", "JOINSTR( Tags )", "joinstr(links)"],
      [
        [ENGINE_JOINED, "pay, income", "l1, l2"],
        ["Income:Salary", "", null],
      ],
    );
    expect(result.structured).toEqual([
      [STOCK_JOINED, "pay,income", "l1,l2"],
      ["Income:Salary", "", null],
    ]);
    expect(result.text).toEqual([
      `${STOCK_JOINED}  pay,income       l1,l2`,
      "Income:Salary",
    ]);
    const aliased = await answer(
      "SELECT DISTINCT joinstr(accounts) AS a FROM entries",
      ["a"],
      [["Assets:Cash, Income:Salary"]],
    );
    expect(aliased.structured).toEqual([["Assets:Cash,Income:Salary"]]);
  });

  it("sizes the text column to the rewritten values", async () => {
    queryLedgerFilesResult.mockResolvedValue({
      columns: ["joinstr(tags)"],
      rows: [["a, b, c"]],
      errors: [],
    } as unknown as QueryResult);
    const { text } = await makeService().queryShellText({
      ledgerId: "open_ledger/example",
      userId: undefined,
      query: "SELECT joinstr(tags)",
    });
    expect(text).toBe("joinstr(tags)\n-------------\na,b,c        \n");
  });

  it("leaves an expression over joinstr, and other strings, as the engine wrote them", async () => {
    const result = await answer(
      "SELECT upper(joinstr(tags)) AS u, narration AS joinstr, joinstr(upper(payee)) AS p, payee",
      ["u", "joinstr", "p", "payee"],
      [["PAY, INCOME", "a, b", "SHOP, INC", "Shop, Inc"]],
    );
    expect(result.structured).toEqual([
      ["PAY, INCOME", "a, b", "SHOP, INC", "Shop, Inc"],
    ]);
  });
});
