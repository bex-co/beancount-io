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

/**
 * The note's repro, as the engine answers `SELECT date, description WHERE
 * account = 'Assets:Cash'`: `* "" "empty payee"`, `* "Shop" ""`, `* "" ""`,
 * then `* "only narration"` (no payee), `* "Both" "parts"` and a bare `*`.
 */
const ENGINE_ROWS: CellValue[][] = [
  ["2026-02-01", " | empty payee"],
  ["2026-02-02", "Shop | "],
  ["2026-02-03", " | "],
  ["2026-02-04", "only narration"],
  ["2026-02-05", "Both | parts"],
  ["2026-02-06", ""],
];

/** What stock beanquery 0.2.0 answers for the same six transactions. */
const STOCK = ["empty payee", "Shop", "", "only narration", "Both | parts", ""];

/**
 * w31-routine/161: the engine joins an empty payee or narration into `description`
 * with ` | `, where stock drops the empty part. MCP, REST and GraphQL all
 * read these two renderers, so both answer stock's text.
 */
describe("LedgerShellService description column", () => {
  beforeEach(() => queryLedgerFilesResult.mockReset());

  it("drops the separator an empty payee or narration leaves", async () => {
    const result = await answer(
      "SELECT date, description WHERE account = 'Assets:Cash'",
      ["date", "description"],
      ENGINE_ROWS,
    );
    expect(result.structured.map((row) => row[1])).toEqual(STOCK);
    expect(result.text).toEqual([
      "2026-02-01  empty payee",
      "2026-02-02  Shop",
      "2026-02-03",
      "2026-02-04  only narration",
      "2026-02-05  Both | parts",
      "2026-02-06",
    ]);
  });

  it("sizes the text column to the stripped values", async () => {
    queryLedgerFilesResult.mockResolvedValue({
      columns: ["date", "description"],
      rows: [["2026-02-02", "Groceries | "]],
      errors: [],
    } as unknown as QueryResult);
    const { text } = await makeService().queryShellText({
      ledgerId: "open_ledger/example",
      userId: undefined,
      query: "SELECT date, description",
    });
    expect(text).toBe(
      "   date     description\n----------  -----------\n2026-02-02  Groceries  \n",
    );
  });

  it("strips an aliased description, and a DISTINCT one", async () => {
    const aliased = await answer(
      "SELECT description AS d",
      ["d"],
      ENGINE_ROWS.map((row) => [row[1] as CellValue]),
    );
    expect(aliased.structured.map((row) => row[0])).toEqual(STOCK);
    const distinct = await answer(
      "SELECT DISTINCT Description",
      ["description"],
      [["Shop | "], [" | Rent"]],
    );
    expect(distinct.structured).toEqual([["Shop"], ["Rent"]]);
    expect(distinct.text).toEqual(["Shop", "Rent"]);
  });

  it("leaves another column named description as the engine wrote it", async () => {
    const result = await answer(
      "SELECT description AS d, payee AS description",
      ["d", "description"],
      [["Shop | ", "Shop | "]],
    );
    expect(result.structured).toEqual([["Shop", "Shop | "]]);
  });

  it("keeps a NULL description, as FROM entries answers for an open", async () => {
    const result = await answer(
      "SELECT description FROM entries",
      ["description"],
      [[null], ["Shop | "]],
    );
    expect(result.structured).toEqual([[null], ["Shop"]]);
    expect(result.types).toEqual([{ name: "description", dtype: "str" }]);
  });

  it("types a numeric description as str, as stock does", async () => {
    const result = await answer(
      "SELECT description",
      ["description"],
      [[" | 1042"], ["2077 | "]],
    );
    expect(result.structured).toEqual([["1042"], ["2077"]]);
    expect(result.types).toEqual([{ name: "description", dtype: "str" }]);
  });

  // w31-routine/617: stockDescription matches by column position rather than
  // alias name, so duplicate aliases never corrupt unrelated sibling columns
  // or drop normalization on an earlier description column.
  it("preserves an earlier column sharing an alias with a later description", async () => {
    const result = await answer(
      "SELECT ' | keep | ' AS d, description AS d LIMIT 1",
      ["d", "d"],
      [[" | keep | ", " | Opening balances"]],
    );
    expect(result.structured).toEqual([[" | keep | ", "Opening balances"]]);
    expect(result.text).toEqual([" | keep |   Opening balances"]);
  });

  it("normalizes an earlier description sharing an alias with a later literal", async () => {
    const result = await answer(
      "SELECT description AS d, ' | keep | ' AS d LIMIT 1",
      ["d", "d"],
      [[" | Opening balances", " | keep | "]],
    );
    expect(result.structured).toEqual([["Opening balances", " | keep | "]]);
    expect(result.text).toEqual(["Opening balances   | keep |"]);
  });

  it("handles bare description beside a duplicate-named literal, DISTINCT, quotes, keywords, and parens", async () => {
    const bareFirst = await answer(
      "SELECT description, ' | keep | ' AS description LIMIT 1",
      ["description", "description"],
      [["Shop | ", " | keep | "]],
    );
    expect(bareFirst.structured).toEqual([["Shop", " | keep | "]]);

    const bareSecond = await answer(
      "SELECT ' | keep | ' AS description, description LIMIT 1",
      ["description", "description"],
      [[" | keep | ", " | Rent"]],
    );
    expect(bareSecond.structured).toEqual([[" | keep | ", "Rent"]]);

    const distinct = await answer(
      "SELECT DISTINCT ' | keep | ' AS d, description AS d",
      ["d", "d"],
      [[" | keep | ", "Shop | "]],
    );
    expect(distinct.structured).toEqual([[" | keep | ", "Shop"]]);

    const quoted = await answer(
      'SELECT \' | keep | \' AS "d", description AS "d" LIMIT 1',
      ["d", "d"],
      [[" | keep | ", " | Rent"]],
    );
    expect(quoted.structured).toEqual([[" | keep | ", "Rent"]]);

    const keywordAlias = await answer(
      "SELECT description AS from, ' | keep | ' AS from LIMIT 1",
      ["from", "from"],
      [["Shop | ", " | keep | "]],
    );
    expect(keywordAlias.structured).toEqual([["Shop", " | keep | "]]);

    const parenthesized = await answer(
      "SELECT (description) AS d, ' | keep | ' AS d LIMIT 1",
      ["d", "d"],
      [[" | Rent", " | keep | "]],
    );
    expect(parenthesized.structured).toEqual([["Rent", " | keep | "]]);
  });

  it("normalizes description in SELECT * over postings and entries, even beside an aliased literal", async () => {
    const postingsCols = [
      "type",
      "id",
      "date",
      "year",
      "month",
      "day",
      "filename",
      "lineno",
      "location",
      "flag",
      "payee",
      "narration",
      "description",
      "tags",
      "links",
      "posting_flag",
      "account",
      "other_accounts",
      "number",
      "currency",
      "cost_number",
      "cost_currency",
      "cost_date",
      "cost_label",
      "position",
      "price",
      "weight",
      "balance",
      "account_balance",
      "meta",
      "accounts",
    ];
    const postingsRow: CellValue[] = postingsCols.map((col) =>
      col === "description" ? " | Opening balances" : null,
    );

    const starOnly = await answer(
      "SELECT * FROM postings LIMIT 1",
      postingsCols,
      [postingsRow],
    );
    expect(starOnly.structured[0]?.[12]).toBe("Opening balances");

    const starThenLiteral = await answer(
      "SELECT *, ' | keep | ' AS description FROM postings LIMIT 1",
      [...postingsCols, "description"],
      [[...postingsRow, " | keep | "]],
    );
    expect(starThenLiteral.structured[0]?.[12]).toBe("Opening balances");
    expect(starThenLiteral.structured[0]?.[31]).toBe(" | keep | ");

    const literalThenStar = await answer(
      "SELECT ' | keep | ' AS description, * FROM postings LIMIT 1",
      ["description", ...postingsCols],
      [[" | keep | ", ...postingsRow]],
    );
    expect(literalThenStar.structured[0]?.[0]).toBe(" | keep | ");
    expect(literalThenStar.structured[0]?.[13]).toBe("Opening balances");

    const entriesCols = [
      "id",
      "type",
      "filename",
      "lineno",
      "date",
      "year",
      "month",
      "day",
      "flag",
      "payee",
      "narration",
      "description",
      "tags",
      "links",
      "meta",
      "accounts",
    ];
    const entriesRow: CellValue[] = entriesCols.map((col) =>
      col === "description" ? "Shop | " : null,
    );
    const entriesStar = await answer(
      "SELECT * FROM #entries LIMIT 1",
      entriesCols,
      [entriesRow],
    );
    expect(entriesStar.structured[0]?.[11]).toBe("Shop");
  });

  it("tracks description provenance through subqueries and wildcards", async () => {
    const literalStar = await answer(
      "SELECT * FROM (SELECT ' | keep | ' AS description) LIMIT 1",
      ["description"],
      [[" | keep | "]],
    );
    expect(literalStar.structured).toEqual([[" | keep | "]]);

    const dupStar1 = await answer(
      "SELECT * FROM (SELECT ' | keep | ' AS d, description AS d) LIMIT 1",
      ["d", "d"],
      [[" | keep | ", " | Opening balances"]],
    );
    expect(dupStar1.structured).toEqual([[" | keep | ", "Opening balances"]]);

    const dupStar2 = await answer(
      "SELECT * FROM (SELECT description AS d, ' | keep | ' AS d) LIMIT 1",
      ["d", "d"],
      [[" | Opening balances", " | keep | "]],
    );
    expect(dupStar2.structured).toEqual([["Opening balances", " | keep | "]]);

    const selectedShadowed = await answer(
      "SELECT description FROM (SELECT ' | keep | ' AS description) LIMIT 1",
      ["description"],
      [[" | keep | "]],
    );
    expect(selectedShadowed.structured).toEqual([[" | keep | "]]);

    const selectedAliased = await answer(
      "SELECT d FROM (SELECT description AS d FROM postings) LIMIT 1",
      ["d"],
      [[" | Opening balances"]],
    );
    expect(selectedAliased.structured).toEqual([["Opening balances"]]);

    const lastWinsAndStar1 = await answer(
      "SELECT d, * FROM (SELECT ' | keep | ' AS d, description AS d) LIMIT 1",
      ["d", "d", "d"],
      [[" | Opening balances", " | keep | ", " | Opening balances"]],
    );
    expect(lastWinsAndStar1.structured).toEqual([
      ["Opening balances", " | keep | ", "Opening balances"],
    ]);

    const lastWinsAndStar2 = await answer(
      "SELECT d, * FROM (SELECT description AS d, ' | keep | ' AS d) LIMIT 1",
      ["d", "d", "d"],
      [[" | keep | ", " | Opening balances", " | keep | "]],
    );
    expect(lastWinsAndStar2.structured).toEqual([
      [" | keep | ", "Opening balances", " | keep | "],
    ]);
  });

  it("does not strip event descriptions or PIVOT BY value columns named description", async () => {
    const eventCol = await answer(
      "SELECT description FROM #events LIMIT 1",
      ["description"],
      [[" | New York | "]],
    );
    expect(eventCol.structured).toEqual([[" | New York | "]]);

    const eventStar = await answer(
      "SELECT * FROM #events LIMIT 1",
      ["date", "type", "description"],
      [["2026-01-02", "location", " | New York | "]],
    );
    expect(eventStar.structured).toEqual([
      ["2026-01-02", "location", " | New York | "],
    ]);

    const pivoted = await answer(
      "SELECT account, payee, first(narration) GROUP BY 1, 2 PIVOT BY 1, 2",
      ["account/payee", "", "description"],
      [["Assets:Cash", "Opening balances", " | keep | "]],
    );
    expect(pivoted.structured).toEqual([
      ["Assets:Cash", "Opening balances", " | keep | "],
    ]);
  });
});
