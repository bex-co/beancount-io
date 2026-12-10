import fs from "fs";
import path from "path";
import { ApolloClient, ApolloLink, Observable, gql } from "@apollo/client";
import { cache } from "../cache";
import { APOLLO_DEFAULT_OPTIONS } from "../default-options";

/**
 * w23-routine/319: Add Budget mounts two reads of `getLedgerAccountDirectives`
 * for one ledger, the close dates and the `open` currencies. Its rows have no
 * id, so each write replaced the other's list, and each watcher went back to
 * the network for what it already had.
 */
const QUERIES = path.join(__dirname, "..", "..", "graphql", "queries");
const document = (file: string) =>
  gql(fs.readFileSync(path.join(QUERIES, file), "utf8"));
const CLOSE_DATES = document("ledgerAccountCloseDates.graphql");
const CURRENCIES = document("ledgerAccountCurrencies.graphql");
const variables = { ledgerId: "example/ledger" };

const row = (account: string, more: Record<string, unknown>) => ({
  __typename: "LedgerAccountItem",
  account,
  ...more,
});
const closeDates = (...accounts: string[]) => ({
  getLedgerAccountDirectives: accounts.map((account) =>
    row(account, { closedAt: null, openedAt: "2026-01-01" }),
  ),
});
const currencies = (entries: [string, string[]][]) => ({
  getLedgerAccountDirectives: entries.map(([account, list]) =>
    row(account, { currencies: list }),
  ),
});
const complete = (query: typeof CLOSE_DATES) =>
  cache.diff({ query, variables, returnPartialData: true, optimistic: false })
    .complete;

describe("the account directives' two selections in the cache", () => {
  afterEach(async () => {
    await cache.reset();
  });

  it("keeps both documents complete whichever is written last", () => {
    cache.writeQuery({
      query: CLOSE_DATES,
      variables,
      data: closeDates("Expenses:Japan", "Expenses:Food"),
    });
    cache.writeQuery({
      query: CURRENCIES,
      variables,
      data: currencies([
        ["Expenses:Japan", ["JPY"]],
        ["Expenses:Food", []],
      ]),
    });
    expect([complete(CLOSE_DATES), complete(CURRENCIES)]).toEqual([true, true]);

    cache.writeQuery({
      query: CLOSE_DATES,
      variables,
      data: closeDates("Expenses:Japan", "Expenses:Food"),
    });
    expect([complete(CLOSE_DATES), complete(CURRENCIES)]).toEqual([true, true]);
    expect(
      cache.readQuery<any>({ query: CURRENCIES, variables })
        .getLedgerAccountDirectives,
    ).toEqual(
      currencies([
        ["Expenses:Japan", ["JPY"]],
        ["Expenses:Food", []],
      ]).getLedgerAccountDirectives,
    );
  });

  it("lets the incoming list decide the accounts and overwrite what it carries", () => {
    cache.writeQuery({
      query: CURRENCIES,
      variables,
      data: currencies([
        ["Expenses:Japan", ["JPY"]],
        ["Expenses:Gone", ["EUR"]],
      ]),
    });
    cache.writeQuery({
      query: CURRENCIES,
      variables,
      data: currencies([
        ["Expenses:New", []],
        ["Expenses:Japan", ["JPY", "USD"]],
      ]),
    });
    expect(
      cache.readQuery<any>({ query: CURRENCIES, variables })
        .getLedgerAccountDirectives,
    ).toEqual(
      currencies([
        ["Expenses:New", []],
        ["Expenses:Japan", ["JPY", "USD"]],
      ]).getLedgerAccountDirectives,
    );
  });
});

describe("the same two reads through a real client", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  afterEach(async () => {
    await cache.reset();
  });

  it("sends each document once", async () => {
    const operations: string[] = [];
    const link = new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          operations.push(operation.operationName);
          observer.next({
            data:
              operation.operationName === "LedgerAccountCurrencies"
                ? currencies([["Expenses:Japan", ["JPY"]]])
                : closeDates("Expenses:Japan"),
          });
          observer.complete();
        }),
    );
    const client = new ApolloClient({
      cache,
      link,
      defaultOptions: APOLLO_DEFAULT_OPTIONS,
    });

    // Add Budget watches both with cache-and-network.
    const watch = (query: typeof CLOSE_DATES) =>
      client
        .watchQuery({ query, variables, fetchPolicy: "cache-and-network" })
        .subscribe({});
    const dates = watch(CLOSE_DATES);
    await settle();
    const allowed = watch(CURRENCIES);
    await settle();
    await settle();
    dates.unsubscribe();
    allowed.unsubscribe();
    client.stop();

    expect(operations).toEqual([
      "LedgerAccountCloseDates",
      "LedgerAccountCurrencies",
    ]);
  });
});
