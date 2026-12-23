import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as feedLogic from "../feed-logic";
import { FeedSource } from "../../../../generated-graphql/types";

/**
 * A ledger row reads its ledger before opening it. The answer counts only for
 * the user and server the row was pressed under. Presses the real `FeedRow`
 * over the real `openAppLinkTarget`, with the read held open.
 */
type Session = { userId: string; serverUrl: string; accessToken: string };
type Node = { type: any; props: Record<string, any>; children: unknown[] };

const SERVER = "https://books.example/";
const alice: Session = {
  userId: "alice",
  serverUrl: SERVER,
  accessToken: "first",
};

const react = {
  useEffect: () => undefined,
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children.flat(),
  }),
};
const nodes = (node: any): Node[] =>
  node && typeof node === "object"
    ? [node, ...(node.children ?? []).flatMap(nodes)]
    : [];
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function load(file: string, modules: Record<string, unknown>) {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  vm.runInNewContext(source, {
    exports,
    React: react,
    setTimeout,
    require: (id: string) => {
      if (!(id in modules)) throw new Error(`Unexpected dependency ${id}`);
      return modules[id];
    },
  });
  return exports;
}

/** Press the row, change the session while its read is pending, then answer. */
async function pressRow(
  during: Session | null,
  answer: "readable" | "rejected",
  atPress: Session | null = alice,
) {
  let session = atPress;
  let ledger = "alice/books";
  let reads = 0;
  const opened: string[] = [];
  const pushed: unknown[] = [];
  let finish: () => void = () => undefined;
  const client = {
    query: () => {
      reads += 1;
      return new Promise((resolve, reject) => {
        finish = () =>
          answer === "readable"
            ? resolve({ data: { getLedger: { id: "alice/other" } } })
            : reject(new Error("Store reset while query was in flight"));
      });
    },
  };
  const shared = {
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Pressable: "Pressable",
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
      InteractionManager: { runAfterInteractions: (fn: () => void) => fn() },
      Linking: { openURL: async (url: string) => void opened.push(url) },
    },
    "@apollo/client": { useApolloClient: () => client },
    "@/common/site-url": { withAppMarker: (url: string) => url },
    "@/common/vars": {
      sessionVar: () => session,
      ledgerVar: (next?: string) => {
        if (next !== undefined) ledger = next;
        return ledger;
      },
    },
  };
  const opener = load(
    path.join(__dirname, "../../../../common/app-links/open-app-link.ts"),
    {
      ...shared,
      "expo-router": { router: { push: (href: unknown) => pushed.push(href) } },
      "@/generated-graphql/graphql": { GetLedgerDocument: "GetLedger" },
      "@/screens/transactions-screen/filters/var": {
        setTransactionFiltersForLedger: () => undefined,
      },
      "@/common/unsaved-edits-guard": {
        confirmDiscardUnsavedEdits: async () => true,
        hasUnsavedEdits: () => false,
      },
      "@/common/hooks/use-close-on-link": {
        closeOpenOverlays: () => undefined,
      },
      "./oauth-callback-url": {},
    },
  );
  const { FeedCard } = load(path.join(__dirname, "..", "feed-card.tsx"), {
    ...shared,
    react,
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "@/common/theme": { fontSizes: {}, fontWeights: {} },
    "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/common/number-locale": { partSeparator: () => " · " },
    "./home-skeletons": { FeedSkeleton: "FeedSkeleton" },
    "@/components/crossfade": { FadeInView: "FadeInView" },
    "@/components/dashboard-card": { DashboardCard: "DashboardCard" },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "@/generated-graphql/graphql": {
      useGetFeedQuery: () => ({
        data: {
          getFeed: {
            items: [
              {
                id: "1",
                title: "Commit",
                link: "/ledger/alice/other/commit/abc123",
                publishedAt: "2026-12-12T00:00:00Z",
                source: FeedSource.LedgerRss,
              },
            ],
          },
        },
        loading: false,
        refetch: () => undefined,
      }),
    },
    "@/generated-graphql/types": { FeedSource },
    "./feed-logic": feedLogic,
    "@/common/hooks/use-current-user": { useCurrentUser: () => ({}) },
    "@/common/vars/server-url": { getServerUrl: () => SERVER },
    "@/common/app-links/open-app-link": opener,
    "@/common/apollo/card-load-state": { selectCardLoadState: () => "ready" },
  });
  const row = nodes(FeedCard({})).find(
    (node) => typeof node.type === "function",
  )!;
  const button = nodes(row.type(row.props)).find(
    (node) => node.type === "Pressable",
  )!;
  button.props.onPress();
  session = during;
  finish();
  await settle();
  return { reads, opened, ledger, pushed: pushed.length };
}

const untouched = { reads: 1, opened: [], ledger: "alice/books", pushed: 0 };

describe("a feed row whose session changes while its ledger is read", () => {
  for (const answer of ["readable", "rejected"] as const) {
    it(`does nothing after sign-out (${answer})`, async () => {
      expect(await pressRow(null, answer)).toEqual(untouched);
    });

    it(`does nothing for another user (${answer})`, async () => {
      const bob = { ...alice, userId: "bob" };
      expect(await pressRow(bob, answer)).toEqual(untouched);
    });

    it(`does nothing on another server (${answer})`, async () => {
      const moved = { ...alice, serverUrl: "https://other.example/" };
      expect(await pressRow(moved, answer)).toEqual(untouched);
    });
  }

  it("still opens the ledger after a token refresh", async () => {
    const refreshed = { ...alice, accessToken: "second" };
    expect(await pressRow(refreshed, "readable")).toEqual({
      reads: 1,
      opened: [],
      ledger: "alice/other",
      pushed: 1,
    });
  });

  it("still hands an unreadable ledger to the browser after a token refresh", async () => {
    const refreshed = { ...alice, accessToken: "second" };
    expect(await pressRow(refreshed, "rejected")).toEqual({
      ...untouched,
      opened: ["https://books.example/ledger/alice/other/commit/abc123"],
    });
  });

  it("reads nothing when pressed signed out", async () => {
    expect(await pressRow(null, "readable", null)).toEqual({
      ...untouched,
      reads: 0,
    });
  });
});
