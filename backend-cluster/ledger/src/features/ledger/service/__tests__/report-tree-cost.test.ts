import type { DirectiveJson } from "@rustledger/wasm";
import type { SerializableTreeNodePublic } from "@/foundation/ledger-api-types";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerFinanceService } from "../ledger-finance-service";

/**
 * w31-routine/482: read `at_value`, Fava 1.31's balance sheet, income
 * statement and trial balance carry each node's `cost` and `cost_children`
 * (`serialise_with_context` passes `with_cost=g.conv == AT_VALUE`). Hosted set
 * neither, so a broker account worth 1,300 USD on 1,000 USD of cost read
 * 1,300 alone on REST, MCP and GraphQL, which all read these trees. The
 * figures are Fava's for the note's ledger (WASM-free).
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

type Tree = SerializableTreeNodePublic;
type Posting = Extract<DirectiveJson, { type: "transaction" }>["postings"][0];
const params = { ledgerId: "synthetic/tree-cost", userId: "synthetic-user" };
const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };

const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: [],
});
const txn = (date: string, postings: Posting[]): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "synthetic",
  tags: [],
  links: [],
  postings,
});
const units = (account: string, number: string, currency: string): Posting => ({
  account,
  units: { number, currency },
});
const vti = (account: string, number: string): Posting => ({
  ...units(account, number, "VTI"),
  cost: { number: { kind: "per_unit", value: "100" }, currency: "USD" },
});
const price = (date: string, number: string): DirectiveJson => ({
  type: "price",
  date,
  currency: "VTI",
  amount: { number, currency: "USD" },
});

/** The note's ledger, plus one share given away when VTI was quoted 125. */
const DIRECTIVES: DirectiveJson[] = [
  ...[
    "Assets:Broker:VTI",
    "Assets:Bank",
    "Equity:Opening-Balances",
    "Expenses:Charity",
  ].map(open),
  txn("2026-01-02", [
    units("Assets:Bank", "5000", "USD"),
    units("Equity:Opening-Balances", "-5000", "USD"),
  ]),
  txn("2026-01-03", [
    vti("Assets:Broker:VTI", "10"),
    units("Assets:Bank", "-1000", "USD"),
  ]),
  price("2026-02-01", "130"),
  price("2026-03-10", "125"),
  txn("2026-03-10", [
    vti("Assets:Broker:VTI", "-1"),
    vti("Expenses:Charity", "1"),
  ]),
  price("2026-04-01", "130"),
];

beforeEach(() => {
  jest.mocked(loadCachedFileMapForRepo).mockResolvedValue({
    files: { "main.bean": 'option "operating_currency" "USD"\n' },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    sourceFiles: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
  jest.mocked(parseLedgerFiles).mockResolvedValue({
    valid: true,
    errors: [],
    options: { operating_currencies: ["USD"], title: null },
    directives: DIRECTIVES,
    directiveCount: DIRECTIVES.length,
  });
});

const finance = () => new LedgerFinanceService(factory as never, {} as never);

const nodes = (tree: Tree): Tree[] => [tree, ...tree.children.flatMap(nodes)];
const find = (tree: Tree, account: string) =>
  nodes(tree).find((node) => node.account === account);

/** Every tree of every report that reads them, under `conversion`. */
async function reportTrees(conversion: string, time?: string) {
  const service = finance();
  const query = { ...params, conversion, time };
  const sheet = await service.getBalanceSheet(query);
  const income = await service.getIncomeStatement(query);
  const trial = await service.getTrialBalance(query);
  const overview = await service.getOverview(query);
  return {
    sheet,
    income,
    trial,
    overview,
    all: [
      sheet.assets_hierarchy_data,
      sheet.liabilities_hierarchy_data,
      sheet.equity_hierarchy_data,
      income.income_hierarchy_data,
      income.expenses_hierarchy_data,
      trial.assets_hierarchy_data,
      trial.liabilities_hierarchy_data,
      trial.equity_hierarchy_data,
      trial.income_hierarchy_data,
      trial.expenses_hierarchy_data,
      overview.assets_hierarchy_data,
      overview.liabilities_hierarchy_data,
      overview.income_hierarchy_data,
      overview.expenses_hierarchy_data,
    ],
  };
}

describe("report trees read at_value carry Fava's cost fields (w31-routine/482)", () => {
  it.each([undefined, "2026"])(
    "reads the holding at cost beside its value, time %s",
    async (time) => {
      const { sheet, trial, overview, all } = await reportTrees(
        "at_value",
        time,
      );
      for (const tree of [
        sheet.assets_hierarchy_data,
        trial.assets_hierarchy_data,
        overview.assets_hierarchy_data,
      ]) {
        expect(find(tree, "Assets:Broker:VTI")).toMatchObject({
          balance: { USD: "1170" },
          cost: { USD: "900" },
          cost_children: { USD: "900" },
        });
        expect(tree).toMatchObject({
          balance_children: { USD: "5170" },
          cost: {},
          cost_children: { USD: "4900" },
        });
      }
      // Fava's unrealized gain is a value with no cost: its lots net at cost.
      // The share given away moves to current earnings with its cost.
      const equity = sheet.equity_hierarchy_data;
      expect(find(equity, "Equity:Earnings:Unrealized")).toMatchObject({
        balance: { USD: "-300" },
        cost: {},
        cost_children: {},
      });
      expect(find(equity, "Equity:Earnings:Current")).toMatchObject({
        balance: { USD: "130" },
        cost: { USD: "100" },
      });
      expect(equity).toMatchObject({
        balance_children: { USD: "-5170" },
        cost_children: { USD: "-4900" },
      });
      expect(
        all.every((tree) =>
          nodes(tree).every(
            (node) =>
              node.cost !== undefined && node.cost_children !== undefined,
          ),
        ),
      ).toBe(true);
    },
  );

  it("reads a flow valued by day at its booked cost", async () => {
    const { income, trial, overview } = await reportTrees("at_value");
    for (const tree of [
      income.expenses_hierarchy_data,
      trial.expenses_hierarchy_data,
      overview.expenses_hierarchy_data,
    ]) {
      expect(find(tree, "Expenses:Charity")).toMatchObject({
        balance: { USD: "125" },
        cost: { USD: "100" },
        cost_children: { USD: "100" },
      });
    }
  });

  it.each(["at_cost", "units", "units_by_cost", "USD"])(
    "leaves both fields out under %s, as Fava does",
    async (conversion) => {
      const { all } = await reportTrees(conversion);
      expect(
        all.some((tree) =>
          nodes(tree).some((node) => "cost" in node || "cost_children" in node),
        ),
      ).toBe(false);
    },
  );
});
