/**
 * w23-routine/494: an entry whose metadata changed elsewhere keeps its ID, and
 * opening it again said "changed or removed". Its cached copy counted as shown
 * while the first read was still on its way, so the answer read as a change made
 * under the user. Runs the real page over the app's own cache and refresh, on
 * Apollo's own hooks; see `editor-harness.ts`.
 */
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { ApolloClient, ApolloLink, Observable, gql } from "@apollo/client";
import {
  SRC,
  load,
  mount,
  nodes,
  react,
  stub,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";
import { cache } from "../../../common/apollo/cache";
import { APOLLO_DEFAULT_OPTIONS } from "../../../common/apollo/default-options";
import * as invalidateLedger from "../../../common/apollo/invalidate-ledger";
import * as unsupported from "../../../common/graphql-unsupported";
import { loadScreen } from "../../edit-transaction-screen/__tests__/fixtures/edit-transaction";

const document = (name: string) =>
  gql(
    fs.readFileSync(
      path.join(SRC, "common/graphql/queries", `${name}.graphql`),
      "utf8",
    ),
  );
const FULL = document("getLedgerTransactionContext");
const BASIC = document("getLedgerEntryContext");
const variables = { entryHash: "e1", ledgerId: "alice/books" };

/** The entry with this receipt number, the only thing that ever differs. */
const entry = (receipt: string) => ({
  entry_hash: "e1",
  date: "2026-08-20",
  flag: "*",
  payee: "Whole Foods",
  narration: "",
  meta: { filename: "main.bean", lineno: 3, receipt },
  postings: [],
  tags: [],
  links: [],
});
const context = (receipt: string) => ({
  getLedgerEntryContext: {
    __typename: "EntryContext",
    slice: `2026-08-20 * "Whole Foods" ""\n  receipt: "${receipt}"`,
    sha256sum: receipt,
    entry: entry(receipt),
    balances_before: null,
    balances_after: null,
    generated_from: null,
  },
});
const refusal = (code: string) => ({
  errors: [{ message: code, extensions: { code } }],
});
const GONE = "gone";
const OFFLINE = "offline";

/** The receipt number in the ledger, or why a read of the entry gets none. */
let server: string;
let olderServer: boolean;
/** Reads on the wire, each answered with the ledger as it was when sent. */
let wire: (() => void)[];
let client: ApolloClient<any>;
/** The copy of the entry in the row that was tapped. */
let row: ReturnType<typeof entry>;
/** What the page offered and showed, each time it was drawn. */
let drawn: { removed: boolean; shows: string; edits: string | null }[];
let alerts: any[];
let sent: unknown[];
/** The id of each delete sent, and whether its answer is lost. */
let deletes: string[];
let answerLost: boolean;

const link = new ApolloLink(
  ({ operationName }) =>
    new Observable((observer) => {
      const now = server;
      const rejected =
        olderServer && operationName === "GetLedgerTransactionContext";
      wire.push(() => {
        if (now === OFFLINE) return observer.error(new Error(OFFLINE));
        observer.next(
          rejected
            ? refusal("GRAPHQL_VALIDATION_FAILED")
            : now === GONE
              ? refusal("NOT_FOUND")
              : { data: context(now) },
        );
        observer.complete();
      });
    }),
);

const hooksFile = require.resolve("@apollo/client/react/hooks");
const apollo = load(
  hooksFile,
  { rehackt: { ...react, useContext: () => ({ client }) } },
  createRequire(hooksFile),
);
const { TransactionDetailScreen } = loadScreen(
  "transaction-detail-screen",
  (alert) => alerts.push(alert),
  {
    "@apollo/client": {
      useApolloClient: () => client,
      useReactiveVar: (follow: any) =>
        follow === stub ? null : apollo.useReactiveVar(follow),
    },
    "@/common/apollo/invalidate-ledger": invalidateLedger,
    "@/generated-graphql/graphql": {
      useDeleteLedgerEntrySourceSliceMutation: () => [
        async ({ variables: { input } }: any) => {
          sent.push(input.sha256sum);
          deletes.push(input.requestId);
          if (answerLost) throw new Error(OFFLINE);
        },
      ],
    },
    "@/common/hooks/use-ledger-errors": {
      useLedgerErrors: () => ({ errors: [] }),
    },
    "@/common/hooks/use-operating-currency": {
      useOperatingCurrency: () => "USD",
    },
    "@/common/hooks/use-today": { useToday: () => "2026-08-21" },
    "@/components/ledger-guard": { useLedgerGuard: () => variables.ledgerId },
    "@/components/menu-button": { MenuButton: "MenuButton" },
    "@/screens/edit-transaction-screen": {
      openEditTransaction: (_router: unknown, { sha256sum }: any) =>
        sent.push(sha256sum),
    },
    "@/screens/transactions-screen/types": { isJournalTransaction: () => true },
    "@/common/single-flight": {
      createSingleFlight: () => ({ busy: () => false, run: (go: any) => go() }),
    },
    "./delete-transaction": {
      deleteTransaction: ({ perform }: any) => perform().catch(() => undefined),
    },
    "./open-transaction-detail": {
      selectStashedTransaction: () => row,
      selectedTransactionVar: stub,
    },
    "./use-removed-state": { useRemovedState: (removed: boolean) => removed },
    "./use-transaction-context": load(
      path.join(__dirname, "..", "use-transaction-context.ts"),
      {
        react,
        "@/common/graphql-unsupported": unsupported,
        "@/generated-graphql/graphql": {
          useGetLedgerTransactionContextQuery: (options: any) =>
            apollo.useQuery(FULL, options),
          useGetLedgerEntryContextQuery: (options: any) =>
            apollo.useQuery(BASIC, options),
        },
      },
      () => stub,
    ),
  },
);

/** Lets Apollo and the page finish what they are doing. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
/** Answers every read on the wire. */
async function answer() {
  await settle();
  wire.splice(0).forEach((reply) => reply());
  await settle();
}
/** A refresh of the ledger that ends now; the page follows its revision. */
const refresh = () => invalidateLedger.invalidateLedgerData(client, "entries");

let tree: any;
/** Edit and Delete of the page as last drawn, or nothing when not offered. */
function actions() {
  const [screen] = nodes(tree, "Stack.Screen");
  const header = screen?.props.options.headerRight?.();
  const [menu] = nodes(header, "MenuButton");
  return {
    edit: nodes(header, "Pressable").at(0)?.props.onPress,
    remove: menu?.props.items.find(
      (item: any) => item.label === "deleteTransaction",
    )?.onPress,
  };
}

async function open(was: {
  listed: string;
  viewed?: string;
  now: string;
  older?: boolean;
}) {
  await cache.reset();
  client = new ApolloClient({
    link,
    cache,
    defaultOptions: APOLLO_DEFAULT_OPTIONS,
  });
  [wire, drawn, alerts, sent, deletes] = [[], [], [], [], []];
  answerLost = false;
  olderServer = Boolean(was.older);
  row = entry(was.listed);
  server = was.now;
  if (was.viewed) {
    client.writeQuery({ query: FULL, variables, data: context(was.viewed) });
  }
  const page = mount(() => {
    const [route] = TransactionDetailScreen().children;
    const body = route.type(route.props);
    tree = body.type(body.props);
    const { edit } = actions();
    edit?.();
    drawn.push({
      removed: tree.type === "RouteLedgerUnavailable",
      shows: nodes(tree, "Text")
        .map(({ children: [text] }) => text)
        .find((text) => typeof text === "string" && text.startsWith("receipt"))
        ?.slice("receipt: ".length),
      edits: edit ? (sent.pop() as string) : null,
    });
  });
  await settle();
  return async () => {
    page.unmount();
    // Apollo lets go of a page's reads a moment after it has gone.
    await settle();
    client.stop();
  };
}
const last = () => drawn[drawn.length - 1];
/** Every checksum the page offered was of the text it showed at that moment. */
const offersOnlyWhatItShows = () =>
  drawn.every(({ shows, edits }) => edits === null || edits === shows);

describe("opening an entry whose metadata changed elsewhere", () => {
  // The list behind can be as old as the last view, or already read again.
  for (const listed of ["old", "new"]) {
    const was = { listed, viewed: "old", now: "new" };
    const overlaps: Record<string, () => unknown> = {
      "nothing else going on": () => undefined,
      "a refresh ending inside its first read": refresh,
      "two refreshes ending inside it": async () => {
        await refresh();
        await refresh();
      },
    };
    for (const [name, meanwhile] of Object.entries(overlaps)) {
      it(`shows its current text, with ${name} (row: ${listed})`, async () => {
        const leave = await open(was);
        expect(last()).toEqual({ removed: false, shows: listed, edits: null });
        await meanwhile();
        await answer();
        await answer();
        await leave();
        expect(drawn.some(({ removed }) => removed)).toBe(false);
        expect(last()).toEqual({ removed: false, shows: "new", edits: "new" });
        expect(offersOnlyWhatItShows()).toBe(true);
      });
    }
  }

  it("does the same for one never viewed, and on a server without generated_from", async () => {
    for (const viewed of [undefined, "old"]) {
      for (const older of [false, true]) {
        const leave = await open({ listed: "old", viewed, now: "new", older });
        // The rejected document, then the one read instead of it.
        await answer();
        await answer();
        await leave();
        expect(drawn.some(({ removed }) => removed)).toBe(false);
        expect(last()).toEqual({ removed: false, shows: "new", edits: "new" });
        expect(offersOnlyWhatItShows()).toBe(true);
      }
    }
  });
});

describe("an entry that changes or goes away once its text was shown", () => {
  for (const change of ["newer", GONE]) {
    it(`reads as changed or removed (now: ${change})`, async () => {
      const leave = await open({ listed: "new", viewed: "old", now: "new" });
      await answer();
      expect(last().edits).toBe("new");
      // Asked to delete it, and changed elsewhere before the answer.
      actions().remove();
      server = change;
      await refresh();
      await answer();
      await leave();
      expect(last().removed).toBe(true);
      expect(offersOnlyWhatItShows()).toBe(true);
      alerts[0].buttons[1].onPress();
      expect(sent).toEqual(["new"]);
    });
  }

  it("counts the cached copy as shown when the first read fails", async () => {
    const leave = await open({ listed: "new", viewed: "old", now: OFFLINE });
    await answer();
    expect(last()).toEqual({ removed: false, shows: "old", edits: "old" });
    // Nor is it asked again and again.
    expect(wire.length).toBe(0);
    server = "new";
    await refresh();
    await answer();
    await leave();
    expect(last().removed).toBe(true);
    expect(offersOnlyWhatItShows()).toBe(true);
  });
});

// w23-routine/549: a second Delete after a lost answer took the identical entry
// beside this one.
describe("deleting an entry again", () => {
  const remove = async () => {
    actions().remove();
    alerts.pop().buttons[1].onPress();
    await settle();
  };

  it("sends the same delete until it is answered, then a new one", async () => {
    const leave = await open({ listed: "new", now: "new" });
    await answer();
    answerLost = true;
    await remove();
    // What a write refreshes; the twin has the same ID and checksum.
    await refresh();
    await answer();
    answerLost = false;
    await remove();
    await remove();
    await leave();
    expect(typeof deletes[0]).toBe("string");
    expect(deletes[1]).toBe(deletes[0]);
    expect(deletes[2] === deletes[0]).toBe(false);
  });
});
