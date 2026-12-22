/**
 * w23-routine/361: after a first load that failed in transit, a screen's Try
 * again or pull re-read its own list and brought it back, but the permission
 * read behind the owner's + stayed failed: Transactions and Accounts kept no
 * +, Files no create button and no lock on main.bean. A real ApolloClient over
 * a server that is down, then back, with permission watchers held open the way
 * `useQuery` holds them, as each mounted screen's `useLedgerAccess` does.
 *
 * Relative requires: the jest-lite runner has no `@/` alias for value imports.
 */
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
  gql,
  type DocumentNode,
  type ObservableQuery,
} from "@apollo/client";
import { APOLLO_DEFAULT_OPTIONS } from "../default-options";
import { rereadOnServerAnswer, serverAnswerLink } from "../server-answers";

const GET_LEDGER = gql`
  query GetLedger($ledgerId: String!) {
    getLedger(ledgerId: $ledgerId) {
      id
      permissions {
        push
        admin
      }
    }
  }
`;

/** What each screen's own Try again or pull reads, by its operation name. */
const SCREEN_READS: Record<string, DocumentNode> = {
  Transactions: gql`
    query GetLedgerJournal($ledgerId: String!) {
      journal(ledgerId: $ledgerId) {
        payee
      }
    }
  `,
  Accounts: gql`
    query TrialBalance($ledgerId: String!) {
      trialBalance(ledgerId: $ledgerId) {
        account
      }
    }
  `,
  Files: gql`
    query getLedgerDirContent($ledgerId: String!) {
      dirContent(ledgerId: $ledgerId) {
        name
      }
    }
  `,
};

const ANSWERS: Record<string, unknown> = {
  GetLedger: {
    getLedger: {
      __typename: "Ledger",
      id: "alice/books",
      permissions: { __typename: "Permissions", push: true, admin: true },
    },
  },
  GetLedgerJournal: { journal: [{ __typename: "Row", payee: "Cafe" }] },
  TrialBalance: { trialBalance: [{ __typename: "Row", account: "Assets" }] },
  getLedgerDirContent: { dirContent: [{ __typename: "File", name: "main" }] },
};

const variables = { ledgerId: "alice/books" };
type Watcher = ObservableQuery<unknown, typeof variables>;
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
/** Waits for an answer that a busy machine may deliver later than one settle. */
const until = async (arrived: () => boolean) => {
  for (let i = 0; i < 100 && !arrived(); i += 1) await settle();
};

/** A server that fails every request in transit while `down`, as offline does. */
function makeClient() {
  const state = { down: true, requests: [] as string[] };
  const server = new ApolloLink(
    (operation) =>
      new Observable((observer) => {
        state.requests.push(operation.operationName);
        setTimeout(() => {
          if (state.down) {
            observer.error(new TypeError("Network request failed"));
            return;
          }
          observer.next({ data: ANSWERS[operation.operationName] as never });
          observer.complete();
        }, 2);
      }),
  );
  const client = new ApolloClient({
    link: ApolloLink.from([serverAnswerLink, server]),
    cache: new InMemoryCache(),
    defaultOptions: APOLLO_DEFAULT_OPTIONS,
  });
  const reads = (name: string) =>
    state.requests.filter((request) => request === name).length;
  return { client, state, reads };
}

/** A watcher kept open across errors, as `useQuery` keeps a mounted screen's. */
function mount(client: ApolloClient<unknown>, query: DocumentNode): Watcher {
  const watcher = client.watchQuery({
    query,
    variables,
    fetchPolicy: "cache-and-network",
  });
  let subscription: { unsubscribe: () => void };
  const onError = () => {
    subscription.unsubscribe();
    subscription = watcher.resubscribeAfterError(() => undefined, onError);
  };
  subscription = watcher.subscribe(() => undefined, onError);
  return watcher;
}

const permissionsOf = (watcher: Watcher) =>
  (watcher.getCurrentResult().data as typeof ANSWERS.GetLedger | undefined) ??
  null;

describe("a permission read that failed in transit on the first load", () => {
  const stops: (() => void)[] = [];
  afterEach(() => {
    stops.splice(0).forEach((stop) => stop());
  });

  for (const [screen, query] of Object.entries(SCREEN_READS)) {
    it(`reads again when ${screen}' own Try again is answered, once for every screen holding it`, async () => {
      const { client, state, reads } = makeClient();
      // Home's and this screen's permission reads, and this screen's list.
      const home = mount(client, GET_LEDGER);
      const own = mount(client, GET_LEDGER);
      const list = mount(client, query);
      await settle();
      expect(permissionsOf(home)).toBe(null);
      expect(permissionsOf(own)).toBe(null);
      expect(Boolean(list.getCurrentResult().error)).toBe(true);
      for (const watcher of [home, own]) {
        stops.push(rereadOnServerAnswer("GetLedger", () => watcher.refetch()));
      }
      const before = reads("GetLedger");

      state.down = false;
      await list.refetch();
      await until(() => [home, own].every((held) => permissionsOf(held)));
      await settle();

      expect(reads("GetLedger") - before).toBe(1);
      expect(permissionsOf(home)).toEqual(ANSWERS.GetLedger);
      expect(permissionsOf(own)).toEqual(ANSWERS.GetLedger);
    });
  }

  it("sends nothing while every request still fails in transit", async () => {
    const { client, reads } = makeClient();
    const own = mount(client, GET_LEDGER);
    const list = mount(client, SCREEN_READS.Transactions);
    await settle();
    stops.push(rereadOnServerAnswer("GetLedger", () => own.refetch()));
    const before = reads("GetLedger");

    await list.refetch().catch(() => undefined);
    await settle();

    expect(reads("GetLedger")).toBe(before);
    expect(permissionsOf(own)).toBe(null);
  });

  it("keeps listening after a re-read that fails again, and stops when told", async () => {
    const { client, state, reads } = makeClient();
    const own = mount(client, GET_LEDGER);
    const list = mount(client, SCREEN_READS.Accounts);
    await settle();
    let refetches = 0;
    const stop = rereadOnServerAnswer("GetLedger", () => {
      refetches += 1;
      return Promise.reject(new Error("Network request failed"));
    });

    state.down = false;
    await list.refetch();
    await settle();
    await list.refetch();
    await settle();
    expect(refetches).toBe(2);

    stop();
    await list.refetch();
    await settle();
    expect(refetches).toBe(2);
    expect(reads("GetLedger")).toBe(1);
    expect(permissionsOf(own)).toBe(null);
  });
});

describe("rereadOnServerAnswer", () => {
  it("skips the read's own answer and reads one at a time", async () => {
    const { client, state } = makeClient();
    state.down = false;
    let refetches = 0;
    let finish = () => {};
    const stop = rereadOnServerAnswer(
      "GetLedger",
      () =>
        new Promise<void>((resolve) => {
          refetches += 1;
          finish = resolve;
        }),
    );
    try {
      await client.query({ query: GET_LEDGER, variables });
      await settle();
      expect(refetches).toBe(0);

      await client.query({ query: SCREEN_READS.Files, variables });
      await settle();
      await client.query({
        query: SCREEN_READS.Transactions,
        variables,
      });
      await settle();
      // The first re-read is still out.
      expect(refetches).toBe(1);

      finish();
      await settle();
      await client.query({
        query: SCREEN_READS.Accounts,
        variables,
      });
      await settle();
      expect(refetches).toBe(2);
    } finally {
      stop();
    }
  });
});
