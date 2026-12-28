/**
 * w23-routine/532: on a slow connection + right after a save opened a page
 * titled "Ledger" instead of New Transaction, because the save dropped the
 * ledger's permissions with its other cached reads. The form now opens on the
 * last answer, which must not outlive a refusal, a sign-out or another ledger.
 *
 * The real guard, access hook, save read-back and refusal link over a real
 * Apollo client, and a server that answers when the test lets it.
 *
 * Relative requires: the jest-lite runner has no `@/` alias for value imports.
 */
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
  type FetchResult,
  type ObservableQuery,
} from "@apollo/client";
import { APOLLO_DEFAULT_OPTIONS } from "../../common/apollo/default-options";
import { invalidateLedgerData } from "../../common/apollo/invalidate-ledger";
import { refusedAccessLink } from "../../common/apollo/refused-access";

const SRC = path.join(__dirname, "..", "..");
const document = (name: string) =>
  gql(
    fs.readFileSync(
      path.join(SRC, "common", "graphql", "queries", `${name}.graphql`),
      "utf8",
    ),
  );
const GET_LEDGER = document("getLedger");
const READ_CONTEXT = document("ledgerReadContext");
const BOOKS = "alice/books";
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
/** Without the warning a failed read-back logs, which these cases mean to cause. */
const quietly = async (run: () => Promise<unknown>) => {
  const { warn } = console;
  console.warn = () => undefined;
  await run();
  await settle();
  console.warn = warn;
};

type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
type Watch = ObservableQuery<any, { ledgerId: string }>;

/** A ledger as the server describes it, in every field the two reads select. */
const ledger = (id: string, push: boolean, accounts: string[]) => ({
  __typename: "Ledger",
  id,
  name: id.split("/")[1],
  fullName: id,
  private: true,
  empty: false,
  size: 1,
  createdAt: "2026-01-01",
  description: "",
  permissions: { __typename: "Permission", admin: false, pull: true, push },
  attributes: { __typename: "LedgerAttributes", accounts, currencies: ["EUR"] },
  options: {
    __typename: "LedgerOptions",
    nameAssets: "Activos",
    nameLiabilities: "Pasivos",
    nameEquity: "Patrimonio",
    nameIncome: "Ingresos",
    nameExpenses: "Gastos",
    operatingCurrency: ["EUR"],
  },
});
const refused = (code: string): FetchResult => ({
  data: null,
  errors: [{ message: "Refused", extensions: { code } } as any],
});

function world() {
  const server = {
    push: true,
    accounts: ["Activos:Banco"],
    /** What GetLedger gets instead of the ledger. */
    instead: undefined as FetchResult | Error | undefined,
    sent: [] as string[],
  };
  let gate: Promise<void> = Promise.resolve();
  let release = () => undefined as void;
  let selected = BOOKS;

  const cache = new InMemoryCache();
  const http = new ApolloLink(
    ({ operationName, variables }) =>
      new Observable((observer) => {
        server.sent.push(operationName);
        void gate.then(() => {
          const { instead } = server;
          if (instead instanceof Error && operationName === "GetLedger") {
            observer.error(instead);
            return;
          }
          observer.next(
            operationName === "GetLedger" && instead
              ? (instead as FetchResult)
              : {
                  data: {
                    getLedger: ledger(
                      variables.ledgerId,
                      server.push,
                      server.accounts,
                    ),
                  },
                },
          );
          observer.complete();
        });
      }),
  );
  const client = new ApolloClient({
    link: ApolloLink.from([refusedAccessLink(cache), http]),
    cache,
    defaultOptions: APOLLO_DEFAULT_OPTIONS,
  });

  /** Watches a read as `useQuery` does, through an error included. */
  const watch = (query: typeof GET_LEDGER, ledgerId: string): Watch => {
    const watched = client.watchQuery({
      query,
      variables: { ledgerId },
      fetchPolicy: "cache-and-network",
    });
    const next = () => undefined;
    const error = () => (watched as any).resubscribeAfterError(next, error);
    watched.subscribe(next, error);
    return watched;
  };

  /** Mounts the guard round a form; the result says what it shows now. */
  const openForm = () => {
    const slots: any[] = [];
    let cursor = 0;
    const react = {
      Fragment: "Fragment",
      useRef: (current: unknown) => (slots[cursor++] ??= { current }),
      useState: (value: unknown) => {
        const slot = (slots[cursor++] ??= { value });
        return [slot.value, (next: unknown) => (slot.value = next)];
      },
      useEffect: () => undefined,
      createElement: (type: unknown, props: any, ...children: unknown[]) => ({
        type,
        props: props ?? {},
        children: children.flat().filter(Boolean),
      }),
    };
    const watched = new Map<string, Watch>();
    const modules: Record<string, unknown> = {
      react,
      "react-native": {
        AccessibilityInfo: { announceForAccessibility: () => undefined },
        ActivityIndicator: "ActivityIndicator",
        Pressable: "Pressable",
        Text: "Text",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "expo-router": {
        Stack: { Screen: "Stack.Screen" },
        useRouter: () => ({ canGoBack: () => true }),
      },
      "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
      "@apollo/client": { useReactiveVar: (read: () => unknown) => read() },
      "@/common/vars": { ledgerVar: () => selected },
      "@/common/opening-ledger": { useAwaitsLedger: () => false },
      "@/common/guest/guest-context": { useGuest: () => null },
      "@/common/hooks/use-route-params": { useRouteParams: () => ({}) },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key }),
      },
      "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
      "@/common/theme": { useTheme: () => ({ colorTheme: {} }) },
      "@/components/loading-tile": { LoadingTile: "LoadingTile" },
      "@/components/stack-back-button": { StackBackButton: "StackBackButton" },
      "@/generated-graphql/graphql": {
        useGetLedgerQuery: ({ variables: { ledgerId }, skip }: any) => {
          if (skip) return { loading: false };
          const read =
            watched.get(ledgerId) ??
            watched.set(ledgerId, watch(GET_LEDGER, ledgerId)).get(ledgerId)!;
          return { ...read.getCurrentResult(), refetch: () => read.refetch() };
        },
      },
    };
    const load = (file: string): Record<string, any> => {
      const exports: Record<string, any> = {};
      const { outputText } = ts.transpileModule(
        fs.readFileSync(path.join(SRC, file), "utf8"),
        {
          compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            jsx: ts.JsxEmit.React,
          },
        },
      );
      vm.runInNewContext(outputText, {
        exports,
        React: react,
        require: (id: string) =>
          modules[id] ?? require(path.join(SRC, id.slice(2))),
      });
      return exports;
    };
    for (const hook of ["use-ledger-access", "use-retry-busy"]) {
      modules[`@/common/hooks/${hook}`] = load(`common/hooks/${hook}.ts`);
    }
    const { LedgerWriteGuard } = load("components/ledger-write-guard.tsx");

    /** "form", or the page in its place: its lines, and "loading" for tiles. */
    return (): string | string[] => {
      cursor = 0;
      const shown: string[] = [];
      const walk = (node: Node | string) => {
        if (typeof node === "string") shown.push(node);
        else if (node.type !== "LoadingTile") (node.children as any).map(walk);
        else if (!shown.includes("loading")) shown.push("loading");
      };
      const tree = LedgerWriteGuard({ children: "form" });
      if (tree === "form") return "form";
      walk(tree);
      return shown;
    };
  };

  return {
    server,
    client,
    openForm,
    accountsList: () => {
      const read = watch(READ_CONTEXT, BOOKS);
      return () =>
        (read.getCurrentResult().data as any)?.getLedger.attributes.accounts;
    },
    select: (ledgerId: string) => {
      selected = ledgerId;
    },
    /** Holds every answer until `answer`. */
    hold: () => {
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    answer: async () => {
      release();
      await settle();
    },
    /** What a save does once the write has answered. */
    save: async () => {
      void invalidateLedgerData(client, "entries");
      await settle();
    },
    getLedgers: () => server.sent.filter((op) => op === "GetLedger").length,
  };
}

/** Transactions, open on a ledger that can be written, right after a save. */
async function savedOnASlowConnection() {
  const app = world();
  const transactions = app.openForm();
  transactions();
  await settle();
  app.hold();
  await app.save();
  return { ...app, transactions };
}

const LOADING = ["loading", "back"];

describe("a form opened while a save is still being read back", () => {
  it("opens at once, on the last answer", async () => {
    const app = await savedOnASlowConnection();
    const form = app.openForm();
    expect(form()).toBe("form");
    await app.answer();
    expect(form()).toBe("form");
  });

  it("waits when nothing was ever read of the ledger, with only Back", async () => {
    const app = world();
    app.hold();
    const form = app.openForm();
    expect(form()).toEqual(LOADING);
    await app.answer();
    expect(form()).toBe("form");
  });

  it("gives way to an answer that the ledger is now read-only", async () => {
    const app = await savedOnASlowConnection();
    const form = app.openForm();
    expect(form()).toBe("form");
    app.server.push = false;
    await app.answer();
    const readOnly = ["ledgerReadOnly", "discoveryTitle", "back"];
    expect(form()).toEqual(readOnly);
    app.hold();
    expect(app.openForm()()).toEqual(readOnly);
  });

  it("stays through a read that failed in transit", async () => {
    const app = await savedOnASlowConnection();
    const form = app.openForm();
    form();
    app.server.instead = new TypeError("Network request failed");
    await quietly(app.answer);
    expect(form()).toBe("form");
  });

  for (const [code, says] of [
    ["NOT_FOUND", "ledgerGoneTitle"],
    ["FORBIDDEN", "discoveryLoadError"],
    ["UNAUTHENTICATED", "discoveryLoadError"],
  ] as const) {
    it(`gives way to ${code}, which the next form does not forget`, async () => {
      const app = await savedOnASlowConnection();
      const form = app.openForm();
      expect(form()).toBe("form");
      app.server.instead = refused(code);
      const before = app.getLedgers();
      await quietly(app.answer);
      expect(form()[0]).toBe(says);
      expect(app.transactions()[0]).toBe(says);
      // Each open screen asks once more at most; a refusal starts no loop.
      expect(app.getLedgers() - before <= 2).toBe(true);

      app.hold();
      const next = app.openForm();
      expect(next()).toEqual(LOADING);
      await app.answer();
      expect(next()[0]).toBe(says);
    });
  }

  it("forgets the answer with the account it was given to", async () => {
    const app = await savedOnASlowConnection();
    expect(app.openForm()()).toBe("form");
    await quietly(() => app.client.clearStore());
    expect(app.openForm()()).toEqual(LOADING);
  });

  it("says nothing about another ledger", async () => {
    const app = await savedOnASlowConnection();
    const form = app.openForm();
    expect(form()).toBe("form");
    app.select("bob/taxes");
    expect(form()).toEqual(LOADING);
    expect(app.openForm()()).toEqual(LOADING);
  });

  it("does not open on a ledger that now answers by another name", async () => {
    const app = await savedOnASlowConnection();
    const form = app.openForm();
    expect(form()).toBe("form");
    app.server.instead = {
      data: { getLedger: ledger("alice/renamed", true, []) },
    };
    await app.answer();
    expect(Array.isArray(form())).toBe(true);
    app.hold();
    expect(Array.isArray(app.openForm()())).toBe(true);
  });
});

describe("the ledger's own read after a save", () => {
  // w21/056: an opened account reaches Accounts only through this read.
  it("brings in an account the save opened, on the screen already open", async () => {
    const app = world();
    const accounts = app.accountsList();
    await settle();
    app.server.accounts = ["Activos:Banco", "Gastos:Comida"];
    await app.save();
    expect(accounts()).toEqual(["Activos:Banco", "Gastos:Comida"]);
  });

  it("gives a picker opened meanwhile the accounts known so far, then the new", async () => {
    const app = world();
    app.accountsList();
    await settle();
    app.server.accounts = ["Activos:Banco", "Gastos:Comida"];
    app.hold();
    await app.save();
    const picker = app.accountsList();
    expect(picker()).toEqual(["Activos:Banco"]);
    await app.answer();
    expect(picker()).toEqual(["Activos:Banco", "Gastos:Comida"]);
  });
});
