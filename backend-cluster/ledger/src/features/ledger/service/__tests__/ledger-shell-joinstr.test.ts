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

  // w31-routine/617: stockJoinstr matches by column position rather than alias
  // name, so duplicate aliases never corrupt unrelated sibling columns or drop
  // normalization on an earlier joinstr column.
  it("preserves an earlier column sharing an alias with a later joinstr", async () => {
    const result = await answer(
      "SELECT 'a, b' AS x, joinstr(tags) AS x LIMIT 1",
      ["x", "x"],
      [["a, b", "t1, t2"]],
    );
    expect(result.structured).toEqual([["a, b", "t1,t2"]]);
    expect(result.text).toEqual(["a, b  t1,t2"]);
  });

  it("normalizes an earlier joinstr sharing an alias with a later literal", async () => {
    const result = await answer(
      "SELECT joinstr(tags) AS x, 'a, b' AS x LIMIT 1",
      ["x", "x"],
      [["t1, t2", "a, b"]],
    );
    expect(result.structured).toEqual([["t1,t2", "a, b"]]);
    expect(result.text).toEqual(["t1,t2  a, b"]);
  });

  it("handles parenthesized joinstr and subquery provenance", async () => {
    const parens = await answer(
      "SELECT 'a, b' AS x, (joinstr(tags)) AS x, joinstr((tags)) AS y LIMIT 1",
      ["x", "x", "y"],
      [["a, b", "t1, t2", "t3, t4"]],
    );
    expect(parens.structured).toEqual([["a, b", "t1,t2", "t3,t4"]]);

    const subStar = await answer(
      "SELECT * FROM (SELECT 'a, b' AS x, joinstr(tags) AS x) LIMIT 1",
      ["x", "x"],
      [["a, b", "t1, t2"]],
    );
    expect(subStar.structured).toEqual([["a, b", "t1,t2"]]);

    const subAlias = await answer(
      "SELECT x FROM (SELECT joinstr(tags) AS x FROM postings) LIMIT 1",
      ["x"],
      [["t1, t2"]],
    );
    expect(subAlias.structured).toEqual([["t1,t2"]]);

    const subSetAlias = await answer(
      "SELECT joinstr(t) FROM (SELECT tags AS t) LIMIT 1",
      ["joinstr(t)"],
      [["t1, t2"]],
    );
    expect(subSetAlias.structured).toEqual([["t1,t2"]]);

    const subShadowedTags = await answer(
      "SELECT joinstr(tags) FROM (SELECT 'a, b' AS tags) LIMIT 1",
      ["joinstr(tags)"],
      [["a, b"]],
    );
    expect(subShadowedTags.structured).toEqual([["a, b"]]);
  });
});
