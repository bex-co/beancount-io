import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// Execute the actual guard and permission hook, substituting only React/native
// hosts and query results. A former account's writable cache is deliberately
// present while the guest views mount.
let guest: { ledgerId: string } | null = { ledgerId: "open_ledger/example" };
let listReads = 0;
let permissionSkip = false;
let permissionRefetches = 0;
let storePurchaseKeys: (string | null)[] = [];
const react = {
  createContext: () => ({ Provider: "Provider" }),
  createElement: (type: any, props: any, ...children: unknown[]): any =>
    typeof type === "function"
      ? type({ ...props, children })
      : { type, props, children },
  memo: (component: unknown) => component,
  useEffect() {},
};
function load(file: string): any {
  const exports = {};
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(path.join(__dirname, file), "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    }).outputText,
    {
      exports,
      React: react,
      require(id: string) {
        if (id === "react") return react;
        if (id === "react-native")
          return {
            StyleSheet: { create: (value: unknown) => value },
            View: "View",
            Text: "Text",
          };
        if (id === "@apollo/client")
          return { useReactiveVar: (read: () => unknown) => read() };
        if (id === "@/common/vars")
          return {
            ledgerVar: () => "previous/private",
            sessionVar: () => null,
          };
        if (id === "@/common/guest/guest-context")
          return { useGuest: () => guest };
        if (id === "@/common/ledger-access")
          return require("../../ledger-access");
        if (id === "@/common/graphql-error-codes")
          return require("../../graphql-error-codes");
        if (id === "@/common/apollo/server-answers")
          return require("../../apollo/server-answers");
        if (id === "@/generated-graphql/graphql")
          return {
            useListLedgersQuery: () => {
              listReads += 1;
              return {};
            },
            useLedgerReadContextQuery: () => ({}),
            useGetLedgerQuery: (options: { skip: boolean }) => {
              permissionSkip = options.skip;
              return {
                data: {
                  getLedger: {
                    id: "previous/private",
                    permissions: { push: true, admin: true },
                  },
                },
                // Apollo's refetch sends the read even when it is skipped.
                refetch: async () => {
                  permissionRefetches += 1;
                },
              };
            },
          };
        if (id === "expo-router")
          return { useRouter: () => ({}), Redirect: "Redirect" };
        if (id === "@/common/rtl")
          return { directionalIcon: (name: string) => name };
        if (id === "@/common/theme")
          return { useTheme: () => ({ colorTheme: {} }) };
        if (id === "@/common/hooks")
          return { useThemeStyle: (fn: any) => fn({}) };
        if (id === "@/common/hooks/use-translations")
          return { useTranslations: () => ({ t: (key: string) => key }) };
        if (id === "@/common/hooks/use-retry-busy")
          return {
            useRetryBusy: () => ({ busy: false, retry: async () => undefined }),
          };
        if (id === "@expo/vector-icons") return {};
        if (id === "@/components/stack-back-button")
          return { StackBackButton: "Back" };
        if (id === "@/common/hooks/use-foreground-refresh")
          return { useForegroundRefresh: () => undefined };
        if (id === "@/common/apollo/unconfirmed-write-refresh")
          return { UnconfirmedWriteRefresh: "UnconfirmedWriteRefresh" };
        if (id === "@/common/server-url-validation")
          return { isOfficialServerUrl: () => true };
        if (id === "@/common/vars/server-url")
          return { getServerUrl: () => "https://beancount.io/" };
        if (id === "@/common/store-purchase/store-purchases")
          return {
            useStorePurchases: (key: string | null) => {
              storePurchaseKeys.push(key);
            },
          };
        if (id === "@/common/ledger-directory/ledger-directory-provider")
          return {
            LedgerDirectoryProvider: () => {
              throw new Error("Guest must not mount an account directory");
            },
            useOptionalLedgerDirectory: () => null,
          };
        if (id === "@/components/inline-error")
          return {
            InlineError: ({
              message,
              style,
            }: {
              message: string;
              style?: unknown;
            }) => ({
              type: "Text",
              props: { style, accessibilityRole: "alert" },
              children: [message],
            }),
          };
        if (id === "@/common/opening-ledger")
          return { useAwaitsLedger: () => false };
        if (id === "./ledger-opening") return {};
        throw new Error(`Unexpected dependency: ${id}`);
      },
    },
  );
  return exports;
}
const { LedgerGuard } = load(
  "../../../components/ledger-guard/ledger-guard.tsx",
);
const { useLedgerAccess } = load("../../hooks/use-ledger-access.ts");
const { default: AppLayout } = load("../../../../app/(app)/_layout.tsx");

describe("guest guards with a previously authenticated cache", () => {
  afterEach(() => {
    guest = { ledgerId: "open_ledger/example" };
  });
  it("provides only the selected example and does not list an account's ledgers", () => {
    listReads = 0;
    const tree = LedgerGuard({ children: "public reports" });
    expect(tree.props.value.ledgerId).toBe("open_ledger/example");
    expect(listReads).toBe(0);
  });
  it("skips the previous ledger permission query and refuses its cached write grant", () => {
    expect(useLedgerAccess().canWrite).toBe(false);
    expect(permissionSkip).toBe(true);
  });
  it("keeps the existing signed-in write permission behavior", () => {
    guest = null;
    expect(useLedgerAccess().canWrite).toBe(true);
    expect(permissionSkip).toBe(false);
  });
  // LedgerWriteGuard's Try again re-reads the permissions.
  it("sends no permission read when a guest's screen retries", async () => {
    permissionRefetches = 0;
    await useLedgerAccess().refetch();
    expect(permissionRefetches).toBe(0);
  });
  it("re-reads a signed-in owner's permissions when the screen retries", async () => {
    guest = null;
    permissionRefetches = 0;
    await useLedgerAccess().refetch();
    expect(permissionRefetches).toBe(1);
  });
  it("redirects the protected route layout to Welcome even with a selected guest ledger", () => {
    storePurchaseKeys = [];
    const tree = AppLayout();
    expect(tree.type).toBe("Redirect");
    expect(tree.props.href).toBe("/auth/welcome");
    // No account, so no store purchase is confirmed for anyone (ADR 001 D7).
    expect(storePurchaseKeys).toEqual([null]);
  });
});

// w21/867: transaction detail's context query was missing from the guest
// allowlist, so every example transaction showed a stale banner.
describe("the guest allowlist and transaction detail", () => {
  const client = require("fs")
    .readFileSync(
      require("path").join(__dirname, "..", "guest-client.ts"),
      "utf8",
    )
    .replace(/\s+/g, "");
  const hook = require("fs")
    .readFileSync(
      require("path").join(
        __dirname,
        "..",
        "..",
        "..",
        "screens",
        "transaction-detail-screen",
        "use-transaction-context.ts",
      ),
      "utf8",
    )
    .replace(/\s+/g, "");

  it("lets a guest read the context transaction detail asks for", () => {
    expect(hook.includes("useGetLedgerTransactionContextQuery(")).toBe(true);
    expect(client.includes('"GetLedgerTransactionContext",')).toBe(true);
  });

  it("treats a missing entry there as the entry's, not the example's", () => {
    expect(
      client.includes(
        'constITEM_OPERATIONS=newSet(["GetLedgerEntryContext","GetLedgerTransactionContext",]);',
      ),
    ).toBe(true);
  });
});
