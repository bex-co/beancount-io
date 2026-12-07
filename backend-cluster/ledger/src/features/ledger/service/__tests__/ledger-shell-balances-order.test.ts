import type {
  CellValue,
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";
import { clearQueryLedgerCache } from "@/foundation/rustledger/engine";
import { LedgerShellService } from "../ledger-shell-service";

/**
 * w31-routine/268: stock's `BALANCES` lists the accounts by type (`ORDER BY
 * account_sortkey(account)`: Assets, Liabilities, Equity, Income, Expenses, as
 * the ledger's `name_*` options name them), then by name. The engine lists
 * them by name alone. This runs the statement through `queryShell` and
 * `queryShellText`, the path REST, GraphQL and MCP share, down to the engine
 * with only the WASM stubbed: the stub answers in the engine's order. The
 * live order is pinned against stock by the BQL oracle (`balances-*`).
 */
const mockSource = { text: "" };
const mockAnswer: { rows: CellValue[][] } = { rows: [] };

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: () => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () =>
          ({ title: null, operating_currencies: [] }) as LedgerOptions,
        getDirectives: () => [] as DirectiveJson[],
        expandPads: () => ({
          directives: [] as DirectiveJson[],
          padding_transactions: [],
          errors: [],
        }),
        directiveCount: () => 0,
        query: (): QueryResult => ({
          columns: ["account", "balance"],
          rows: mockAnswer.rows,
          errors: [],
        }),
        free: () => undefined,
      }),
    },
    query: () => ({ columns: ["account", "balance"], rows: [], errors: [] }),
  }),
}));

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(async () => ({
    files: { "main.beancount": mockSource.text },
    entryPoint: "main.beancount",
  })),
}));

const inventory = (number: string): CellValue =>
  ({
    positions: [{ units: { number, currency: "USD" } }],
  }) as unknown as CellValue;

type ShellTable = { table: { rows: unknown[][] } };

async function balances(source: string, engineRows: [string, string][]) {
  mockSource.text = source;
  mockAnswer.rows = engineRows.map(([account, number]) => [
    account,
    inventory(number),
  ]);
  const service = new LedgerShellService(
    { getPublicApiClient: jest.fn(async () => ({})) } as never,
    {} as never,
  );
  const params = {
    ledgerId: "open_ledger/example",
    userId: undefined,
    query: "BALANCES",
  };
  const shell = (await service.queryShell(params)) as ShellTable;
  const { text } = await service.queryShellText(params);
  return {
    structured: shell.table.rows.map((row) => row[0]),
    text: text
      .split("\n")
      .slice(2)
      .map((line) => line.split(/\s+/)[0])
      .filter((account) => account !== ""),
  };
}

describe("LedgerShellService BALANCES order", () => {
  beforeEach(() => clearQueryLedgerCache());

  it("lists all five roots by account type, as stock does", async () => {
    const result = await balances(
      [
        "2026-01-01 open Assets:Bank:Checking USD",
        "2026-01-01 open Liabilities:CreditCard:Visa USD",
        "",
      ].join("\n"),
      [
        ["Assets:Bank:Checking", "2960.00"],
        ["Assets:Cash", "37.00"],
        ["Equity:Opening-Balances", "-1000.00"],
        ["Expenses:Food", "12.50"],
        ["Expenses:Transport", "3.00"],
        ["Income:Salary", "-2000.00"],
        ["Liabilities:CreditCard:Visa", "-12.50"],
      ],
    );
    const stock = [
      "Assets:Bank:Checking",
      "Assets:Cash",
      "Liabilities:CreditCard:Visa",
      "Equity:Opening-Balances",
      "Income:Salary",
      "Expenses:Food",
      "Expenses:Transport",
    ];
    expect(result.structured).toEqual(stock);
    expect(result.text).toEqual(stock);
  });

  it("orders renamed roots by the type the ledger's options give them", async () => {
    const result = await balances(
      [
        'option "name_income" "Revenue"',
        'option "name_equity" "Capital"',
        "2026-01-01 open Assets:Cash USD",
        "",
      ].join("\n"),
      [
        ["Assets:Cash", "150"],
        ["Capital:Opening", "-100"],
        ["Expenses:Food", "5"],
        ["Liabilities:Card", "-5"],
        ["Revenue:Job", "-50"],
      ],
    );
    const stock = [
      "Assets:Cash",
      "Liabilities:Card",
      "Capital:Opening",
      "Revenue:Job",
      "Expenses:Food",
    ];
    expect(result.structured).toEqual(stock);
    expect(result.text).toEqual(stock);
  });
});
