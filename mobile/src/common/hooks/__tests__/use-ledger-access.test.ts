import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
  gql,
} from "@apollo/client";

/**
 * w23-routine/361: a permission read that failed in transit on the first load
 * hid the owner's + on every screen, and a screen's own Try again or pull did
 * not read it again. Runs the real hook, with React and its query stubbed, and
 * the server's answers sent through the real link: the hook reads its
 * permissions again on the next answer only when it has none and the server
 * was never reached.
 *
 * Relative requires: the jest-lite runner has no `@/` alias for value imports.
 */
const serverAnswers = require("../../apollo/server-answers");

let guest: { ledgerId: string } | null = null;
let ledgerId: string | null = "alice/books";
let awaiting = false;
let read: { data?: unknown; error?: unknown } = {};
let refetches = 0;
const cleanups: (() => void)[] = [];

const hookExports: Record<string, any> = {};
vm.runInNewContext(
  ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "use-ledger-access.ts"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText,
  {
    exports: hookExports,
    require: (id: string) => {
      if (id === "react")
        return {
          useEffect: (effect: () => (() => void) | void) => {
            const cleanup = effect();
            if (cleanup) cleanups.push(cleanup);
          },
        };
      if (id === "@apollo/client")
        return { useReactiveVar: (value: () => unknown) => value() };
      if (id === "@/common/vars") return { ledgerVar: () => ledgerId };
      if (id === "@/common/opening-ledger")
        return { useAwaitsLedger: () => awaiting };
      if (id === "@/generated-graphql/graphql")
        return {
          useGetLedgerQuery: ({ skip }: { skip: boolean }) => ({
            ...(skip ? {} : read),
            loading: false,
            refetch: async () => {
              refetches += 1;
            },
          }),
        };
      if (id === "@/common/ledger-access")
        return require("../../ledger-access");
      if (id === "@/common/guest/guest-context")
        return { useGuest: () => guest };
      if (id === "@/common/apollo/server-answers") return serverAnswers;
      throw new Error(`Unexpected dependency ${id}`);
    },
  },
);
const { useLedgerAccess } = hookExports;

/** The server answering one of a screen's own reads, through the app's link. */
async function answer(operationName: string): Promise<void> {
  const client = new ApolloClient({
    link: ApolloLink.from([
      serverAnswers.serverAnswerLink,
      new ApolloLink(
        () =>
          new Observable((observer) => {
            observer.next({ data: { rows: [] } });
            observer.complete();
          }),
      ),
    ]),
    cache: new InMemoryCache(),
  });
  await client.query({
    query: gql(`query ${operationName} { rows { id } }`),
    fetchPolicy: "no-cache",
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
}

const permissions = {
  getLedger: { id: "alice/books", permissions: { push: true, admin: true } },
};
const offline = { networkError: new TypeError("Network request failed") };

beforeEach(() => {
  guest = null;
  ledgerId = "alice/books";
  awaiting = false;
  read = {};
  refetches = 0;
});
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
});

describe("useLedgerAccess after a failed first read", () => {
  it("reads the permissions again once the server answers a screen's own read", async () => {
    read = { error: offline };
    expect(useLedgerAccess().canWrite).toBe(false);
    await answer("GetLedgerJournal");
    expect(refetches).toBe(1);
  });

  it("does not take its own answer for one", async () => {
    read = { error: offline };
    useLedgerAccess();
    await answer("GetLedger");
    expect(refetches).toBe(0);
  });

  it("stops listening when the screen unmounts", async () => {
    read = { error: offline };
    useLedgerAccess();
    cleanups.splice(0).forEach((cleanup) => cleanup());
    await answer("TrialBalance");
    expect(refetches).toBe(0);
  });

  it("leaves cached permissions to their failed refetch (w21/151)", async () => {
    read = { data: permissions, error: offline };
    expect(useLedgerAccess().canWrite).toBe(true);
    await answer("TrialBalance");
    expect(refetches).toBe(0);
  });

  it("takes a refusal as the answer", async () => {
    read = {
      error: {
        graphQLErrors: [{ extensions: { code: "FORBIDDEN" } }],
        networkError: null,
      },
    };
    useLedgerAccess();
    await answer("getLedgerDirContent");
    expect(refetches).toBe(0);
  });

  it("reads nothing for a guest or before a ledger is chosen", async () => {
    read = { error: offline };
    guest = { ledgerId: "open_ledger/example" };
    useLedgerAccess();
    guest = null;
    ledgerId = null;
    useLedgerAccess();
    await answer("GetLedgerJournal");
    expect(refetches).toBe(0);
  });

  it("waits for nothing once the permissions are read", async () => {
    read = { data: permissions };
    useLedgerAccess();
    await answer("GetLedgerJournal");
    expect(refetches).toBe(0);
  });
});

// w23-routine/464: the form a link opens for another ledger was up under the
// previous one's permissions, taking entries for it or calling it read-only.
describe("useLedgerAccess while a link opens another ledger", () => {
  it("knows nothing yet, and reads nothing of the previous one", async () => {
    read = { data: permissions };
    awaiting = true;
    const access = useLedgerAccess();
    expect(access.canWrite).toBe(false);
    expect(access.unknownAccess).toBe("loading");
    expect(access.loading).toBe(true);
    await access.refetch();
    expect(refetches).toBe(0);
    awaiting = false;
    expect(useLedgerAccess().canWrite).toBe(true);
  });
});
