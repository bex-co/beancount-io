import {
  ApolloClient,
  ApolloLink,
  gql,
  InMemoryCache,
  type DocumentNode,
} from "@apollo/client";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { print } from "graphql";
import { of } from "rxjs";
import { describe, expect, it } from "vitest";
import {
  GetLedgerBalanceSheetDocument,
  GetLedgerIncomeStatementDocument,
  GetLedgerPayeeTransactionsDocument,
  GetLedgerTrialBalanceDocument,
} from "@/graphql/definitions";
import { newerFieldsLink } from "../newer-fields-link";

/**
 * w3-routine/695. The statement reads ask for `otherHierarchyData` and
 * `unrootedAccounts`, which a gateway older than backend-v2 3dc4df92a refuses
 * as unknown, failing the whole read. The link asks again without them.
 */

const node = (account: string, balance: Record<string, string> = {}) => ({
  __typename: "SerializableTreeNode",
  account,
  balance,
  balanceChildren: balance,
  children: [],
  hasTxns: true,
  cost: null,
  costChildren: null,
});

const trialBalance = {
  __typename: "TrialBalanceData",
  assetsHierarchyData: node("Assets", { USD: "100.00" }),
  liabilitiesHierarchyData: node("Liabilities"),
  equityHierarchyData: node("Equity", { USD: "-100.00" }),
  incomeHierarchyData: node("Income"),
  expensesHierarchyData: node("Expenses"),
  valuationAdjustment: {},
  roundingResidual: {},
};

const balanceSheet = {
  __typename: "BalanceSheetData",
  assetsHierarchyData: node("Assets", { USD: "100.00" }),
  liabilitiesHierarchyData: node("Liabilities"),
  equityHierarchyData: node("Equity", { USD: "-100.00" }),
  netWorthData: [],
  assetsData: [],
  liabilitiesData: [],
  equityData: [],
};

const incomeStatement = {
  __typename: "IncomeStatementData",
  incomeHierarchyData: node("Income", { USD: "-50.00" }),
  expensesHierarchyData: node("Expenses", { USD: "20.00" }),
  incomeData: [],
  expensesData: [],
  netProfitData: [],
};

/** Production's refusal of a field its schema lacks, as of 2026-12-09. */
const unknownField = (field: string, type: string) => ({
  message: `Cannot query field "${field}" on type "${type}". Did you mean "assetsHierarchyData"?`,
  extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
});

/**
 * An API that answers `data` but refuses every `lacks` field the query names,
 * recording each query it was sent.
 */
function api(
  data: Record<string, unknown>,
  lacks: ReadonlyArray<readonly [field: string, type: string]>,
) {
  const sent: string[] = [];
  const link = new ApolloLink((operation) => {
    const query = print(operation.query);
    sent.push(query);
    const errors = lacks
      .filter(([field]) => new RegExp(`\\b${field}\\b`).test(query))
      .map(([field, type]) => unknownField(field, type));
    return of(errors.length ? { errors } : { data });
  });
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: newerFieldsLink.concat(link),
  });
  return { client, sent };
}

describe.each<
  [string, DocumentNode, string, Record<string, unknown>, string, string]
>([
  [
    "Trial Balance",
    GetLedgerTrialBalanceDocument,
    "getLedgerTrialBalance",
    trialBalance,
    "otherHierarchyData",
    "TrialBalanceData",
  ],
  [
    "Balance Sheet",
    GetLedgerBalanceSheetDocument,
    "getLedgerBalanceSheet",
    balanceSheet,
    "unrootedAccounts",
    "BalanceSheetData",
  ],
  [
    "Income Statement",
    GetLedgerIncomeStatementDocument,
    "getLedgerIncomeStatement",
    incomeStatement,
    "unrootedAccounts",
    "IncomeStatementData",
  ],
])("%s", (_name, query, root, report, field, type) => {
  const variables = { ledgerId: "demo/books", conversion: "at_cost" };

  it(`reads from an API without ${field}, answering it null`, async () => {
    const { client, sent } = api({ [root]: report }, [[field, type]]);

    const { data } = await client.query({ query, variables });

    expect(data).toEqual({ [root]: { ...report, [field]: null } });
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain(field);
    expect(sent[1]).not.toContain(field);
    // The cache holds a whole answer, so a cache-first page reads it back
    // instead of asking again.
    expect(client.readQuery({ query, variables })).toEqual(data);
  });

  it(`keeps ${field} from an API that serves it`, async () => {
    const value =
      field === "otherHierarchyData"
        ? [node("Vermögen", { USD: "3000.00" })]
        : ["Vermögen:Bank"];
    const { client, sent } = api({ [root]: { ...report, [field]: value } }, []);

    const { data } = await client.query({ query, variables });

    expect(data).toEqual({ [root]: { ...report, [field]: value } });
    expect(sent).toHaveLength(1);
  });
});

describe("a refusal the list does not cover reaches the reader unasked again", () => {
  const payeeLookup = { ledgerId: "demo/books", payee: "Café" };
  const unrootedTransactions = gql`
    query UnrootedTransactions($ledgerId: String!, $payee: String!) {
      getLedgerPayeeTransactions(ledgerId: $ledgerId, payee: $payee) {
        unrootedAccounts
      }
    }
  `;
  const trialBalanceAtCost = {
    ledgerId: "demo/books",
    conversion: "at_cost",
  };

  it.each<
    [
      string,
      DocumentNode,
      Record<string, unknown>,
      Array<readonly [string, string]>,
    ]
  >([
    [
      "a field it does not name",
      GetLedgerPayeeTransactionsDocument,
      payeeLookup,
      [["tags", "Transaction"]],
    ],
    [
      "a listed field on another type",
      unrootedTransactions,
      payeeLookup,
      [["unrootedAccounts", "Transaction"]],
    ],
    [
      "a listed field alongside another refusal",
      GetLedgerTrialBalanceDocument,
      trialBalanceAtCost,
      [
        ["otherHierarchyData", "TrialBalanceData"],
        ["roundingResidual", "TrialBalanceData"],
      ],
    ],
  ])("%s", async (_case, query, variables, lacks) => {
    const { client, sent } = api({}, lacks);

    const failure = await client
      .query({ query, variables })
      .catch((error: unknown) => error);

    expect(CombinedGraphQLErrors.is(failure)).toBe(true);
    expect(sent).toHaveLength(1);
  });
});
