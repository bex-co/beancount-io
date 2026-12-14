import fs from "fs";
import path from "path";
import {
  ApolloClient,
  ApolloLink,
  Observable,
  gql,
  type ApolloQueryResult,
} from "@apollo/client";
import { cache } from "../cache";
import { APOLLO_DEFAULT_OPTIONS } from "../default-options";
import { LEDGER_SCOPE_FIELDS } from "../invalidate-ledger";
import { throughToday } from "../../balance-util";

/**
 * w23-routine/433: the Accounts tab reads the trial balance through today
 * (w21/674), and a root field is stored once per set of arguments, so each day
 * read into a new entry. An offline open on any later day found nothing cached
 * and showed "Failed to load", where m34 promised the last-fetched tree.
 */
const TRIAL_BALANCE = gql(
  fs.readFileSync(
    path.join(
      __dirname,
      "..",
      "..",
      "graphql",
      "queries",
      "trialBalance.graphql",
    ),
    "utf8",
  ),
);
const LEDGER = "example/ledger";
const YESTERDAY = throughToday("2026-12-13");
const TODAY = throughToday("2026-12-14");

const root = (account: string, balance: number) => ({
  __typename: "SerializableTreeNode",
  account,
  balance: { USD: balance },
  balanceChildren: { USD: balance },
  children: [],
  hasTxns: true,
});
const tree = (assets: number) => ({
  getLedgerTrialBalance: {
    __typename: "TrialBalanceData",
    assetsHierarchyData: root("Assets", assets),
    liabilitiesHierarchyData: root("Liabilities", 0),
    equityHierarchyData: root("Equity", 0),
    incomeHierarchyData: root("Income", 0),
    expensesHierarchyData: root("Expenses", 0),
  },
});
const variables = (time: string | undefined, conversion = "at_value") => ({
  ledgerId: LEDGER,
  time,
  conversion,
});
const write = (time: string | undefined, assets: number, conversion?: string) =>
  cache.writeQuery({
    query: TRIAL_BALANCE,
    variables: variables(time, conversion),
    data: tree(assets),
  });
const assetsOf = (time: string | undefined, conversion?: string) =>
  cache.readQuery<ReturnType<typeof tree>>({
    query: TRIAL_BALANCE,
    variables: variables(time, conversion),
  })?.getLedgerTrialBalance.assetsHierarchyData.balance ?? null;

describe("the through-today trial balance in the cache", () => {
  afterEach(async () => {
    await cache.reset();
  });

  it("is found on a later day", () => {
    write(YESTERDAY, 1200);
    expect(assetsOf(TODAY)).toEqual({ USD: 1200 });
  });

  it("is replaced by the later day's read", () => {
    write(YESTERDAY, 1200);
    write(TODAY, 1500);
    expect(assetsOf(YESTERDAY)).toEqual({ USD: 1500 });
  });

  it("stays apart from a read with no time", () => {
    write(YESTERDAY, 1200);
    expect(assetsOf(undefined)).toBe(null);
    write(undefined, 9999);
    expect(assetsOf(TODAY)).toEqual({ USD: 1200 });
    expect(assetsOf(undefined)).toEqual({ USD: 9999 });
  });

  it("stays apart from any other time", () => {
    write(YESTERDAY, 1200);
    expect(assetsOf("2026-01-01 - 2026-06-30")).toBe(null);
    expect(assetsOf("0001 - 2026-12")).toBe(null);
  });

  it("keeps one entry per conversion and per ledger", () => {
    write(YESTERDAY, 1200);
    write(YESTERDAY, 7, "units");
    expect(assetsOf(TODAY)).toEqual({ USD: 1200 });
    expect(assetsOf(TODAY, "units")).toEqual({ USD: 7 });
    expect(
      cache.readQuery({
        query: TRIAL_BALANCE,
        variables: { ...variables(TODAY), ledgerId: "other/ledger" },
      }),
    ).toBe(null);
  });

  it("is still dropped by a ledger write's invalidation", () => {
    write(YESTERDAY, 1200);
    for (const fieldName of LEDGER_SCOPE_FIELDS.entries) {
      cache.evict({ id: "ROOT_QUERY", fieldName });
    }
    cache.gc();
    expect(assetsOf(TODAY)).toBe(null);
  });

  it("survives the persisted round trip of a cold start", () => {
    write(YESTERDAY, 1200);
    const persisted = JSON.stringify(cache.extract());
    cache.reset();
    expect(assetsOf(TODAY)).toBe(null);
    cache.restore(JSON.parse(persisted));
    expect(assetsOf(TODAY)).toEqual({ USD: 1200 });
  });
});

describe("a new day through a real client", () => {
  type Result = ApolloQueryResult<ReturnType<typeof tree>>;
  const waitFor = async (condition: () => boolean) => {
    const deadline = Date.now() + 2_000;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error("condition never held");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  const serve = (answer: (time: string) => ReturnType<typeof tree> | Error) => {
    const asked: string[] = [];
    const link = new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          const time = operation.variables.time as string;
          asked.push(time);
          const reply = answer(time);
          if (reply instanceof Error) observer.error(reply);
          else {
            observer.next({ data: reply });
            observer.complete();
          }
        }),
    );
    const client = new ApolloClient({
      cache,
      link,
      defaultOptions: APOLLO_DEFAULT_OPTIONS,
    });
    return { client, asked };
  };
  // As `useTrialBalance` watches it.
  const watch = (client: ApolloClient<unknown>, time: string) => {
    const results: Result[] = [];
    const errors: unknown[] = [];
    const observable = client.watchQuery<ReturnType<typeof tree>>({
      query: TRIAL_BALANCE,
      variables: variables(time),
      fetchPolicy: "cache-and-network",
    });
    const subscription = observable.subscribe({
      next: (result) => results.push(result),
      error: (error) => errors.push(error),
    });
    return { observable, subscription, results, errors };
  };
  const assets = (result: Result | undefined) =>
    result?.data?.getLedgerTrialBalance.assetsHierarchyData.balance;

  afterEach(async () => {
    await cache.reset();
  });

  it("draws the last tree at once and still asks for today's (w21/674)", async () => {
    const { client, asked } = serve((time) =>
      tree(time === YESTERDAY ? 1200 : 1500),
    );
    const read = watch(client, YESTERDAY);
    await waitFor(() => assets(read.results.at(-1))?.USD === 1200);

    // Midnight: `useToday` moves on, and `useQuery` reobserves with the
    // hook's fetch policy and the new range.
    const before = read.results.length;
    void read.observable.reobserve({
      fetchPolicy: "cache-and-network",
      variables: variables(TODAY),
    });
    await waitFor(() => assets(read.results.at(-1))?.USD === 1500);
    read.subscription.unsubscribe();
    client.stop();

    expect(asked).toEqual([YESTERDAY, TODAY]);
    // No first-load gap: the new range began on yesterday's tree.
    expect(assets(read.results[before])).toEqual({ USD: 1200 });
  });

  it("opens offline on a later day with the last tree on screen", async () => {
    write(YESTERDAY, 1200);
    const { client, asked } = serve(
      () => new TypeError("Network request failed"),
    );
    const read = watch(client, TODAY);
    await waitFor(() => read.errors.length > 0);
    read.subscription.unsubscribe();
    client.stop();

    expect(asked).toEqual([TODAY]);
    expect(assets(read.results[0])).toEqual({ USD: 1200 });
  });
});
