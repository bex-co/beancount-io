import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LedgerLayout } from "@/common/components/ledger-layout";
import ImportPage from "../import-page";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutate: vi.fn(),
  useMutation: vi.fn(),
  refetch: vi.fn(),
  aiCategorize: vi.fn(),
  llmParse: vi.fn(),
  authenticated: true,
  authUnavailable: false,
  invalidate: vi.fn(async () => {}),
}));

// The failed-renewal banner reads billing state the shell under test does
// not provide; it has its own tests.
vi.mock("@/common/components/billing/failed-renewal-banner", () => ({
  FailedRenewalBanner: () => null,
}));
vi.mock("@/common/components/billing/billing-status-banner", () => ({
  BillingStatusBanner: () => null,
}));
vi.mock(
  "@/common/components/ledger-layout/limit-refusal-reader-provider",
  () => ({
    LimitRefusalReaderProvider: ({ children }: { children: React.ReactNode }) =>
      children,
  }),
);
vi.mock("@/common/hooks/use-safe-return-path", () => ({
  useSafeReturnPath: () => "/ledger/open_ledger/example/import",
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({ ledgerOwner: "open_ledger", ledgerName: "example" }),
  useNavigate: () => vi.fn(),
  useLocation: () => ({
    pathname: "/ledger/open_ledger/example/import",
    href: "/ledger/open_ledger/example/import",
  }),
  useRouterState: () => false,
  useRouter: () => ({ invalidate: mocks.invalidate }),
  // No RouterProvider here; the leave guard has its own suite (w5/1311).
  useBlocker: () => ({ status: "idle" }),
  Outlet: () => <ImportPage />,
  ClientOnly: ({ children }: { children: ReactNode }) => <>{children}</>,
  Link: ({
    to,
    search,
    children,
  }: {
    to: string;
    search?: { next?: string };
    children: ReactNode;
  }) => (
    <a
      href={search?.next ? `${to}?next=${encodeURIComponent(search.next)}` : to}
    >
      {children}
    </a>
  ),
}));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  // No account directory: the account-availability check stays out of the way.
  useQuery: (
    document: { definitions: { name?: { value: string } }[] },
    options: unknown,
  ) =>
    document.definitions[0]?.name?.value === "GetLedgerAccountDirectives"
      ? { data: undefined, loading: false }
      : mocks.query(document, options),
  useMutation: mocks.useMutation,
}));
// The refresh after a write has its own suite (w5/1230).
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useLedgerWriteRefresh: () => () => {},
}));

vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => mocks.authenticated,
}));
vi.mock("@/common/hooks/use-auth-status", () => ({
  useAuthStatus: () =>
    mocks.authUnavailable
      ? "unavailable"
      : mocks.authenticated
        ? "signed-in"
        : "signed-out",
}));

vi.mock("@/common/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock(
  "@/common/providers/react-native-bridge-provider/react-native-bridge",
  () => ({ isReactNative: () => true }),
);
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  LedgerSearchParamsProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("@/common/components/ui/sidebar.tsx", () => ({
  SidebarProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/common/components/ledger-layout/ledger-sidebar", () => ({
  LedgerSidebar: () => null,
}));
vi.mock(
  "@/common/components/ledger-layout/ledger-layout-background-queries",
  () => ({
    LedgerLayoutBackgroundQueries: () => null,
  }),
);
vi.mock("@/common/components/ledger-layout/layout-header", () => ({
  LayoutHeader: () => null,
}));
vi.mock("@/common/components/ledger-layout/ledger-layout-loading", () => ({
  LedgerLayoutLoading: () => <div role="status">Loading ledger access</div>,
}));
vi.mock("@/common/components/ai-cfo-upgrade-panel", () => ({
  AiCfoUpgradePanel: () => <div>AI CFO upgrade</div>,
}));
vi.mock("../../hooks/use-llm-parser", () => ({
  useLLMParser: () => ({ parseFile: mocks.llmParse }),
}));
// The duplicate check reads the ledger; these rows are new (w2/122).
vi.mock("../../hooks/use-import-duplicates", () => ({
  useImportDuplicates: () => new Set<string>(),
}));
vi.mock("../../hooks/use-ai-categorization", () => ({
  useAICategorization: () => ({
    categorizeTransactions: mocks.aiCategorize,
    loading: false,
  }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: ({
    value,
    onValueChange,
    placeholder,
    disabled,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    placeholder: string;
    disabled?: boolean;
  }) => (
    <input
      aria-label={placeholder}
      value={value}
      disabled={disabled}
      onChange={(event) => onValueChange(event.target.value)}
    />
  ),
  CurrencyCombobox: ({
    value,
    onValueChange,
  }: {
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <input
      aria-label="currency"
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    />
  ),
}));

const ledger = {
  id: "open_ledger/example",
  name: "Example",
  permissions: { pull: true, push: false, admin: false },
  options: { operatingCurrency: ["USD"] },
  favaOptions: { conversionCurrencies: [] },
};

function setAccess(
  permissions: typeof ledger.permissions | null,
  queryState: { loading?: boolean; error?: Error } = {},
) {
  mocks.query.mockReturnValue({
    data: { getLedger: { ...ledger, permissions } },
    loading: false,
    error: undefined,
    refetch: mocks.refetch,
    ...queryState,
  });
}

function expectNoWriteWorkflow(container: HTMLElement) {
  expect(container.querySelector('input[type="file"]')).toBeNull();
  expect(screen.queryByRole("button", { name: "Browse files" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Continue to Configure" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: /Import \d/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "AI Fill" })).toBeNull();
  expect(mocks.mutate).not.toHaveBeenCalled();
  expect(mocks.aiCategorize).not.toHaveBeenCalled();
  expect(mocks.llmParse).not.toHaveBeenCalled();
}

async function uploadCsvAndConfigure(container: HTMLElement) {
  const user = userEvent.setup();
  const fileInput = container.querySelector('input[type="file"]');
  expect(fileInput).not.toBeNull();
  await user.upload(
    fileInput as HTMLInputElement,
    new File(
      [
        "Date,Payee,Description,Amount\n2026-10-08,QA Synthetic,Preview only,-1.00",
      ],
      "synthetic.csv",
      { type: "text/csv" },
    ),
  );
  expect(await screen.findByText("QA Synthetic")).toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Continue to Configure" }),
  );
  expect(screen.getByText("Configure Import Settings")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "AI Fill" })).toBeEnabled();
  return user;
}

describe("Smart Import ledger access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticated = true;
    mocks.authUnavailable = false;
    mocks.useMutation.mockReturnValue([mocks.mutate, { loading: false }]);
    mocks.mutate.mockResolvedValue({
      data: { bulkEntries: { success: true } },
    });
    setAccess(ledger.permissions);
  });
  afterEach(cleanup);

  it("focuses and describes the new step after choosing a file, Continue, Back and Upload Different File", async () => {
    setAccess({ ...ledger.permissions, push: true });
    const { container } = render(<LedgerLayout />);
    const user = userEvent.setup();
    const findStep = async (name: string) => {
      const title = await screen.findByText(name, { exact: true });
      expect(title).toHaveFocus();
      expect(screen.getByRole("heading", { level: 2, name })).toBe(title);
      return title;
    };
    expect(screen.getByText("Drop your file here")).not.toHaveFocus();
    const browse = screen.getByRole("button", { name: "Browse files" });
    browse.focus();
    await user.upload(
      container.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(
        [
          "Date,Payee,Description,Amount\n" +
            "2026-10-08,First,Valid,-1.00\n" +
            "2026-10-09,Second,Valid,-2.00\n" +
            "2026-10-10,Third,Valid,-3.00\n" +
            "invalid-date,Fourth,Invalid date,-4.00\n" +
            "2026-10-11,Fifth,Invalid amount,invalid-amount\n",
        ],
        "mixed.csv",
        { type: "text/csv" },
      ),
    );
    const preview = await findStep("Preview Imported Data");
    expect(preview).toHaveAccessibleDescription("3 Valid 2 Errors");
    expect(
      screen.getByRole("table", { name: "Preview Imported Data" }),
    ).toBeInTheDocument();
    expect(
      screen
        .getAllByRole("heading")
        .map((heading) => [heading.tagName, heading.textContent]),
    ).toEqual([
      ["H1", "Smart Import"],
      ["H2", "Preview Imported Data"],
      ["H2", "Related Pages"],
    ]);

    screen.getByRole("button", { name: "Continue to Configure" }).focus();
    await user.keyboard("{Enter}");
    await findStep("Configure Import Settings");
    expect(
      screen
        .getAllByRole("heading")
        .map((heading) => [heading.tagName, heading.textContent]),
    ).toEqual([
      ["H1", "Smart Import"],
      ["H2", "Configure Import Settings"],
      ["H3", "Assign Target Accounts"],
      ["H2", "Related Pages"],
    ]);

    screen.getByRole("button", { name: "Back" }).focus();
    await user.keyboard("{Enter}");
    await findStep("Preview Imported Data");
    screen.getByRole("button", { name: "Upload Different File" }).focus();
    await user.keyboard("{Enter}");
    await findStep("Drop your file here");
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("offers an in-place retry when the owner's sign-in probe fails", async () => {
    mocks.authUnavailable = true;
    mocks.authenticated = false;
    setAccess({ admin: true, pull: true, push: true });
    const { container } = render(<LedgerLayout />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The service is temporarily unavailable",
    );
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.queryByText(/read-only for you/)).toBeNull();
    expectNoWriteWorkflow(container);
    await userEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(mocks.invalidate).toHaveBeenCalledTimes(1);
  });

  it("shows an accessible read-only explanation and preserves read navigation without mounting import hooks", () => {
    const { container } = render(<LedgerLayout />);

    expect(screen.getByRole("status")).toHaveTextContent("Import unavailable");
    expect(screen.getByRole("status")).toHaveTextContent(
      "This ledger is read-only for you",
    );
    expectNoWriteWorkflow(container);
    expect(mocks.useMutation).not.toHaveBeenCalled();
    expect(screen.queryByText("AI CFO upgrade")).toBeNull();
    expect(screen.getByRole("link", { name: "Journal" })).toHaveAttribute(
      "href",
      "/ledger/open_ledger/example/journal",
    );
    expect(screen.getByRole("link", { name: "Files" })).toHaveAttribute(
      "href",
      "/ledger/open_ledger/example/files/tree/main",
    );
    expect(screen.getByRole("link", { name: "Query" })).toHaveAttribute(
      "href",
      "/ledger/open_ledger/example/query",
    );
  });

  it("fails closed when ledger permissions have not been resolved", () => {
    setAccess(null);
    const { container } = render(<LedgerLayout />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Write access could not be confirmed",
    );
    expectNoWriteWorkflow(container);
    expect(mocks.useMutation).not.toHaveBeenCalled();
  });

  it("keeps the route unmounted while ledger access loads, even with cached writer permissions", () => {
    setAccess({ ...ledger.permissions, push: true }, { loading: true });
    const { container } = render(<LedgerLayout />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading ledger access",
    );
    expect(screen.queryByRole("heading", { name: "Smart Import" })).toBeNull();
    expectNoWriteWorkflow(container);
    expect(mocks.useMutation).not.toHaveBeenCalled();
  });

  it("keeps the route unmounted when the access read fails and offers retry", async () => {
    setAccess(
      { ...ledger.permissions, push: true },
      { error: new Error("Network error") },
    );
    const { container } = render(<LedgerLayout />);

    expect(
      screen.getByRole("heading", { name: "Network Connection Failed" }),
    ).toBeInTheDocument();
    expectNoWriteWorkflow(container);
    expect(mocks.useMutation).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });

  it("invites an unauthenticated visitor to sign in instead of exposing import controls", () => {
    mocks.authenticated = false;
    setAccess(null);
    const { container } = render(<LedgerLayout />);

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Import unavailable");
    expect(status).toHaveTextContent(
      "Sign in to import transactions into this ledger.",
    );
    expect(status).not.toHaveTextContent("could not be confirmed");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/auth/login?next=%2Fledger%2Fopen_ledger%2Fexample%2Fimport",
    );
    expectNoWriteWorkflow(container);
  });

  it.each(["push", "admin"] as const)(
    "preserves CSV preview and configuration with %s access",
    async (permission) => {
      setAccess({ ...ledger.permissions, [permission]: true });
      const { container } = render(<LedgerLayout />);

      await uploadCsvAndConfigure(container);

      expect(
        screen.getByRole("button", { name: /Import 1 Transaction/ }),
      ).toBeEnabled();
      expect(mocks.mutate).not.toHaveBeenCalled();
      expect(mocks.llmParse).not.toHaveBeenCalled();
    },
  );

  it("submits normally for a writer after CSV preview and account configuration", async () => {
    setAccess({ ...ledger.permissions, push: true });
    const { container } = render(<LedgerLayout />);
    const user = await uploadCsvAndConfigure(container);
    await user.type(
      screen.getByRole("textbox", { name: "Select source account..." }),
      "Assets:Checking",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Select account..." }),
      "Expenses:Supplies",
    );

    await user.click(
      screen.getByRole("button", { name: /Import 1 Transaction/ }),
    );

    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledOnce());
    expect(mocks.mutate).toHaveBeenCalledWith({
      variables: {
        ledgerId: "open_ledger/example",
        // Every entry save is retry-safe (w3-routine/m61).
        requestId: expect.any(String),
        entries: [
          {
            type: "TRANSACTION",
            transaction: {
              date: "2026-10-08",
              flag: "*",
              payee: "QA Synthetic",
              narration: "Preview only",
              postings: [
                {
                  account: "Assets:Checking",
                  units: { number: "-1.00", currency: "USD" },
                },
                {
                  account: "Expenses:Supplies",
                  units: { number: "1.00", currency: "USD" },
                },
              ],
            },
          },
        ],
      },
    });
    const finish = await screen.findByRole(
      "heading",
      { name: "Import Successful!" },
      { timeout: 5000 },
    );
    expect(finish).toHaveFocus();
    expect(finish.tagName).toBe("H2");
  });

  it("removes configuration and AI controls immediately when write permission is lost", async () => {
    setAccess({ ...ledger.permissions, push: true });
    const { container, rerender } = render(<LedgerLayout />);
    await uploadCsvAndConfigure(container);

    setAccess(ledger.permissions);
    rerender(<LedgerLayout />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "This ledger is read-only for you",
    );
    expectNoWriteWorkflow(container);
    expect(screen.queryByText("Configure Import Settings")).toBeNull();
  });
});
