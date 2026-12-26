import fs from "fs";
import path from "path";
import {
  ApolloClient,
  ApolloLink,
  HttpLink,
  InMemoryCache,
  gql,
  type ObservableQuery,
} from "@apollo/client";
import { onError } from "@apollo/client/link/error";
import { Kind, parse } from "graphql";
import { isUnsupportedDocumentError } from "../../graphql-unsupported";
import { isAccessLost } from "../../ledger-access";
import { isAuthTeardownError } from "../../ledger-refusal";
import { settle, installAppClock } from "../../__tests__/fixtures/app-clock";
import { APOLLO_DEFAULT_OPTIONS } from "../default-options";
import {
  createInvalidationGuard,
  invalidateLedgerData,
  setInvalidationPersistence,
} from "../invalidate-ledger";
import { READ_LIMIT_MS, readLimitLink } from "../read-limit";
import { isShowingStaleData } from "../stale-data";

/**
 * w23-routine/559: a read whose answer never came kept the page's spinner, and
 * a pull to refresh joined it, so the page did not recover with the network.
 *
 * Runs the real links, `HttpLink` included, on a real ApolloClient; only
 * `fetch` and the clock are stand-ins. Relative requires: the jest-lite runner
 * has no `@/` alias for value imports.
 */

const { pass, away, running } = installAppClock();

const ROWS = gql`
  query GetRows($ledgerId: String!) {
    getLedgerJournal(ledgerId: $ledgerId)
  }
`;
const variables: Record<string, string> = { ledgerId: "me/books" };
const rows = (value: string) => ({ data: { getLedgerJournal: value } });

type Request = {
  /** The app closed it. */
  closed: boolean;
  /** The headers arrive. */
  begin: () => Promise<void>;
  /** The rest arrives, the headers too if they have not. */
  answer: (body: object) => Promise<void>;
  /** The connection is lost. */
  lose: () => Promise<void>;
};

/** A client on a server that answers only when told to. */
function connect({ links = [] as ApolloLink[] } = {}) {
  const requests: Request[] = [];
  const fetcher = ((_uri: string, options: RequestInit) => {
    let sendHeaders!: (response: Response) => void;
    let sendBody!: (text: string) => void;
    let fail!: (error: Error) => void;
    const headers = new Promise<Response>((resolve, reject) => {
      sendHeaders = resolve;
      fail = reject;
    });
    // Never settles unless answered, an abort included, as Expo's on iOS.
    const body = new Promise<string>((resolve) => (sendBody = resolve));
    const request: Request = {
      closed: false,
      begin: async () => {
        sendHeaders({
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          text: () => body,
        } as Response);
        await settle();
      },
      answer: async (result) => {
        sendBody(JSON.stringify(result));
        await request.begin();
      },
      lose: async () => {
        fail(new TypeError("Network request failed"));
        await settle();
      },
    };
    options.signal?.addEventListener("abort", () => (request.closed = true));
    requests.push(request);
    return headers;
  }) as unknown as typeof fetch;
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([
      ...links,
      readLimitLink,
      new HttpLink({ uri: "https://books.example.test/", fetch: fetcher }),
    ]),
    defaultOptions: APOLLO_DEFAULT_OPTIONS,
  });
  return { client, requests };
}

/** What becomes of a read. */
function follow(read: Promise<{ data?: any }>) {
  const followed = { outcome: "waiting", error: null as unknown };
  read.then(
    ({ data }) => (followed.outcome = data.getLedgerJournal),
    (error: unknown) => {
      followed.outcome = "failed";
      followed.error = error;
    },
  );
  return followed;
}

const query = (client: ApolloClient<unknown>) =>
  follow(client.query({ query: ROWS, variables, fetchPolicy: "network-only" }));

/** A page that has shown "old" since before the connection went dead. */
async function openPage(app = connect()) {
  const page = app.client.watchQuery({ query: ROWS, variables });
  page.subscribe({ next: () => undefined, error: () => undefined });
  await settle();
  await app.requests[0]!.answer(rows("old"));
  return { ...app, page };
}
const shown = (page: ObservableQuery) =>
  page.getCurrentResult().data?.getLedgerJournal;

const LIMIT = READ_LIMIT_MS / 1_000;

describe("a read that gets no answer", () => {
  it("ends a page's refresh with its rows still there, as offline", async () => {
    const { page, requests } = await openPage();
    const pull = follow(page.refetch());
    await pass(LIMIT - 5);
    expect(pull.outcome).toBe("waiting");
    await pass(5);
    expect(pull.outcome).toBe("failed");
    expect(shown(page)).toBe("old");
    const { error, loading } = page.getCurrentResult();
    expect(loading).toBe(false);
    expect(isShowingStaleData({ hasCachedData: true, error })).toBe(true);
    expect(requests[1]!.closed).toBe(true);
    expect(running()).toBe(0);
  });

  it("no longer takes the pulls after it", async () => {
    const { page, requests } = await openPage();
    follow(page.refetch());
    await pass(60);
    // Joined to the dead request, and ends with it.
    const joined = follow(page.refetch());
    expect(requests.length).toBe(2);
    await pass(60);
    expect(joined.outcome).toBe("failed");

    const pull = follow(page.refetch());
    await settle();
    expect(requests.length).toBe(3);
    await requests[2]!.answer(rows("new"));
    expect(pull.outcome).toBe("new");
    expect(shown(page)).toBe("new");
    expect(page.getCurrentResult().error).toBe(undefined);
  });

  it("changes nothing when it is answered after all", async () => {
    const { page, requests } = await openPage();
    const pull = follow(page.refetch());
    await pass(LIMIT);
    await requests[1]!.answer(rows("late"));
    expect(pull.outcome).toBe("failed");
    expect(shown(page)).toBe("old");
  });

  it("is not taken for a sign-out, a lost ledger or an older server", async () => {
    const { client } = connect();
    const read = query(client);
    await pass(LIMIT);
    expect(read.outcome).toBe("failed");
    expect(isAuthTeardownError(read.error)).toBe(false);
    expect(isAccessLost(read.error as never)).toBe(false);
    expect(isUnsupportedDocumentError(read.error)).toBe(false);
  });

  it("has the full time again when it is sent again with a new token", async () => {
    let retried = false;
    const again = onError(({ graphQLErrors, operation, forward }) => {
      if (!graphQLErrors || retried) return undefined;
      retried = true;
      return forward(operation);
    });
    const { client, requests } = connect({ links: [again] });
    const read = query(client);
    await pass(100);
    await requests[0]!.answer({ errors: [{ message: "UNAUTHENTICATED" }] });
    expect(requests.length).toBe(2);
    // The refusal is no answer to the second one.
    await pass(LIMIT - 5);
    expect(read.outcome).toBe("waiting");
    await pass(5);
    expect(read.outcome).toBe("failed");
    expect(requests[1]!.closed).toBe(true);
  });
});

describe("a read whose answer stops in the middle", () => {
  it("ends, although its text never does, and frees the next one", async () => {
    const { page, requests } = await openPage();
    const pull = follow(page.refetch());
    await pass(2);
    await requests[1]!.begin();
    await pass(LIMIT + 5);
    expect(pull.outcome).toBe("failed");
    expect(shown(page)).toBe("old");
    const next = follow(page.refetch());
    await settle();
    await requests[2]!.answer(rows("new"));
    expect(next.outcome).toBe("new");
  });
});

describe("a slow answer", () => {
  it("is taken shortly before the limit", async () => {
    const { client, requests } = connect();
    const read = query(client);
    await pass(LIMIT - 5);
    await requests[0]!.answer(rows("slow"));
    expect(read.outcome).toBe("slow");
    expect(running()).toBe(0);
  });

  it("has the full time again for its text", async () => {
    const { client, requests } = connect();
    const read = query(client);
    await pass(LIMIT - 10);
    await requests[0]!.begin();
    await pass(LIMIT - 5);
    await requests[0]!.answer(rows("large"));
    expect(read.outcome).toBe("large");
  });

  it("is above the limits whose end says more", () => {
    const limitIn = (file: string, name: string) => {
      const source = fs.readFileSync(path.join(__dirname, file), "utf8");
      const value = source.match(new RegExp(`${name} = ([\\d_]+);`))![1]!;
      return Number(value.replace(/_/g, ""));
    };
    // Copy & Reload takes a failed read for an entry that is gone.
    const reload = limitIn(
      "../../../components/code-editor/use-editor-lock.ts",
      "RELOAD_TIMEOUT_MS",
    );
    const gateway = limitIn(
      "../../../../../backend-cluster/backend-v2/src/foundation/fava/create-client.ts",
      "FAVA_WRITE_TIMEOUT_MS",
    );
    expect(READ_LIMIT_MS > reload).toBe(true);
    expect(READ_LIMIT_MS > gateway).toBe(true);
  });
});

describe("a read while the app is in the background", () => {
  it("takes the answer that comes in as the app is back", async () => {
    const { client, requests } = connect();
    const read = query(client);
    await pass(10);
    await away(600);
    expect(read.outcome).toBe("waiting");
    await pass(1);
    await requests[0]!.answer(rows("back"));
    expect(read.outcome).toBe("back");
  });

  it("ends a few seconds after the return without one", async () => {
    const { client } = connect();
    const read = query(client);
    await pass(10);
    await away(600);
    await pass(5);
    expect(read.outcome).toBe("failed");
  });

  it("has the full time for a text that began meanwhile", async () => {
    const { client, requests } = connect();
    const read = query(client);
    await pass(10);
    await away(600);
    await requests[0]!.begin();
    await pass(LIMIT - 5);
    await requests[0]!.answer(rows("back"));
    expect(read.outcome).toBe("back");
  });
});

// Every row of Transactions watches the same read (w23-routine/365).
describe("the read-back after a write", () => {
  /** A page and the ten rows on it. */
  async function openRows() {
    const app = await openPage();
    const watchers = [app.page];
    for (let i = 0; i < 10; i += 1) {
      const row = app.client.watchQuery({
        query: ROWS,
        variables,
        fetchPolicy: "cache-only",
      });
      row.subscribe({ next: () => undefined, error: () => undefined });
      watchers.push(row);
    }
    return { ...app, watchers };
  }

  it("is asked for again by each when the connection was lost", async () => {
    const { client, requests, watchers } = await openRows();
    void invalidateLedgerData(client, "entries");
    await settle();
    await requests[1]!.lose();
    // It may be back already: only the page whose own read it was is stale.
    expect(requests.length).toBe(12);
    for (const again of requests.slice(2)) await again.answer(rows("new"));
    const [page, ...others] = watchers;
    expect(shown(page!)).toBe("old");
    for (const row of others) expect(shown(row)).toBe("new");
  });

  it("fails for all with the one request when that got no answer, and saving goes on", async () => {
    const saving: string[] = [];
    setInvalidationPersistence(
      createInvalidationGuard({
        pause: () => saving.push("pause"),
        resume: () => saving.push("resume"),
        persist: async () => void saving.push("persist"),
      }),
    );
    try {
      const { client, requests, watchers } = await openRows();
      let ended = false;
      void invalidateLedgerData(client, "entries").then(() => (ended = true));
      await settle();
      expect(requests.length).toBe(2);
      await pass(LIMIT + 5);
      expect(requests.length).toBe(2);
      expect(ended).toBe(true);
      // The disk keeps the ledger from before the write.
      expect(saving).toEqual(["pause", "resume"]);
      for (const watcher of watchers) {
        expect(shown(watcher)).toBe("old");
        expect(Boolean(watcher.getCurrentResult().error)).toBe(true);
      }

      // The next refresh of each is a request again, one for them all.
      for (const watcher of watchers) follow(watcher.refetch());
      await settle();
      expect(requests.length).toBe(3);
      await requests[2]!.answer(rows("new"));
      for (const watcher of watchers) expect(shown(watcher)).toBe("new");
    } finally {
      setInvalidationPersistence(null);
    }
  });
});

describe("which operations have a limit", () => {
  it("every read of the app, and no write", async () => {
    const queries = path.join(__dirname, "..", "..", "graphql", "queries");
    const ended: Record<string, string[]> = { query: [], mutation: [] };
    const open: string[] = [];
    for (const file of fs.readdirSync(queries)) {
      if (!file.endsWith(".graphql")) continue;
      const { definitions } = parse(
        fs.readFileSync(path.join(queries, file), "utf8"),
      );
      for (const definition of definitions) {
        if (definition.kind !== Kind.OPERATION_DEFINITION) continue;
        const { operation, name } = definition;
        const { client } = connect();
        const document = gql(`${operation} ${name!.value} { x }`);
        const sent = follow(
          operation === "query"
            ? client.query({ query: document })
            : client.mutate({ mutation: document }),
        );
        await pass(3_600);
        if (sent.outcome === "failed") ended[operation]!.push(name!.value);
        else open.push(operation);
      }
    }
    expect(ended.query!.length > 10).toBe(true);
    expect(ended.mutation).toEqual([]);
    expect(open.includes("query")).toBe(false);
    expect(open.includes("mutation")).toBe(true);
  });
});
