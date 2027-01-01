import { matchesViewport } from "@/test/viewport-media";
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  onTestFinished,
} from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as apolloClient from "@apollo/client/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterContextProvider,
} from "@tanstack/react-router";
import { toast } from "sonner";
import DashboardPage from "../../index";
import { DashboardSidebar } from "../dashboard-sidebar";
import { SidebarProvider } from "@/common/components/ui/sidebar.tsx";
import {
  ListLedgersDocument,
  GetCurrentUserDocument,
  CreateLedgerDocument,
  CreateLedgerInCurrencyDocument,
  UpdateLedgerDocument,
  DeleteLedgerDocument,
  PreviewDeleteLedgerDocument,
  type ListLedgersQuery,
  type CreateLedgerMutation,
  type UpdateLedgerMutation,
  type DeleteLedgerMutation,
  type GetCurrentUserQuery,
} from "@/graphql/definitions";
import {
  createMockQueryResult,
  createMockMutationTuple,
  type MockQueryResult,
} from "@/test/apollo-test-utils";

// Mock dependencies
const mockUseNavigate = vi.fn();

// Links stay real, so their hrefs and new-tab clicks are the browser's
// (w5/1238); only the dialogs' programmatic navigation is mocked.
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => mockUseNavigate(),
}));

function createDashboardRouter() {
  const root = createRootRoute({ component: Outlet });
  const routes = ["/ledger", "/ledger/$ledgerOwner/$ledgerName"].map((path) =>
    createRoute({ getParentRoute: () => root, path }),
  );
  return createRouter({
    routeTree: root.addChildren(routes),
    history: createMemoryHistory({ initialEntries: ["/ledger"] }),
    isServer: false,
  });
}

vi.mock("@apollo/client/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@apollo/client/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useApolloClient: vi.fn(() => ({
    query: vi.fn().mockResolvedValue({}),
    refetchQueries: vi.fn(),
    cache: {
      evict: vi.fn(),
      gc: vi.fn(),
    },
  })),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("../dashboard-layout", () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/features/ledger-list/components/activity-feed", () => ({
  ActivityFeed: () => null,
}));
vi.mock("@/features/ledger-list/components/whats-new", () => ({
  WhatsNew: () => null,
}));

// Mock ReactNativeBridgeProvider context (used by LimitIndicator in LedgerForm)
vi.mock(
  "@/common/providers/react-native-bridge-provider/react-native-bridge-context",
  () => ({
    useReactNativeContext: () => ({ isReactNative: false }),
  }),
);

type ListLedgerItem = ListLedgersQuery["listLedgers"][number];
type ListLedgersQueryResult = MockQueryResult<ListLedgersQuery>;

function makeLedger(overrides: Partial<ListLedgerItem> = {}): ListLedgerItem {
  return {
    __typename: "Ledger",
    id: "alice/personal",
    name: "Personal",
    fullName: "alice/personal",
    httpUrl: "https://example.com/alice/personal",
    sshUrl: "git@example.com:alice/personal",
    private: true,
    empty: false,
    size: 1024,
    createdAt: new Date("2024-01-01T10:00:00Z").toISOString(),
    updatedAt: new Date("2024-01-15T10:00:00Z").toISOString(),
    description: null,
    permissions: {
      __typename: "Permission",
      admin: true,
      pull: true,
      push: true,
    },
    ...overrides,
  };
}

const mockUserResult: MockQueryResult<GetCurrentUserQuery> =
  createMockQueryResult({
    data: {
      userProfile: {
        __typename: "UserProfileResponse",
        id: "user-1",
        tier: "FREE",
        username: "alice",
        email: "alice@example.com",
        firstName: null,
        lastName: null,
        locale: "en",
        emailReportStatus: null,
        hasEverSubscribed: false,
        limits: {
          __typename: "UserLimits",
          ledgersUsed: 1,
          ledgersMax: 3,
          collaboratorsPerLedgerMax: 2,
          maxDirectives: 1000,
        },
      },
    },
  });

const adminLedger = makeLedger({
  id: "alice/personal",
  name: "Personal",
  description: "Household books",
  private: true,
  permissions: {
    __typename: "Permission",
    admin: true,
    pull: true,
    push: true,
  },
});

const viewerLedger = makeLedger({
  id: "bob/shared-books",
  name: "Shared Books",
  fullName: "bob/shared-books",
  private: false,
  description: null,
  updatedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
  permissions: {
    __typename: "Permission",
    admin: false,
    pull: true,
    push: false,
  },
});

describe("DashboardSidebar", () => {
  const mockNavigate = vi.fn();
  const mockRefetch = vi.fn();
  const mockCreateMutation = vi.fn();
  const mockUpdateMutation = vi.fn();
  const mockDeleteMutation = vi.fn();

  let originalMatchMedia: typeof window.matchMedia;
  let router: ReturnType<typeof createDashboardRouter>;

  function setLedgerQueryResult(
    overrides: Partial<ListLedgersQueryResult> & { client?: unknown } = {},
  ) {
    const ledgerResult = createMockQueryResult<ListLedgersQuery>({
      refetch: mockRefetch,
      ...overrides,
    });

    vi.mocked(apolloClient.useQuery).mockImplementation(((
      document: unknown,
    ): unknown => {
      if (document === GetCurrentUserDocument) return mockUserResult;
      if (document === ListLedgersDocument) return ledgerResult;
      throw new Error("Unexpected query document");
    }) as never);
  }

  function renderSidebar(direction: "ltr" | "rtl" = "ltr") {
    router = createDashboardRouter();
    return render(
      <RouterContextProvider router={router}>
        <SidebarProvider>
          <div dir={direction}>
            <DashboardSidebar />
          </div>
        </SidebarProvider>
      </RouterContextProvider>,
    );
  }

  function ledgerRow(name: string) {
    return screen.getByText(name).closest("a") as HTMLAnchorElement;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseNavigate.mockReturnValue(mockNavigate);

    // SidebarProvider relies on matchMedia via useIsMobile; jsdom lacks it
    originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: (query: string): MediaQueryList => ({
        matches: matchesViewport(query),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
    });

    vi.mocked(apolloClient.useMutation).mockImplementation(((
      document: unknown,
    ): unknown => {
      if (
        document === CreateLedgerDocument ||
        document === CreateLedgerInCurrencyDocument
      ) {
        return createMockMutationTuple<CreateLedgerMutation>(
          mockCreateMutation,
        );
      }
      if (document === UpdateLedgerDocument) {
        return createMockMutationTuple<UpdateLedgerMutation>(
          mockUpdateMutation,
        );
      }
      if (document === DeleteLedgerDocument) {
        return createMockMutationTuple<DeleteLedgerMutation>(
          mockDeleteMutation,
        );
      }
      throw new Error("Unexpected mutation document");
    }) as never);
  });

  afterEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
  });

  describe("loading state", () => {
    it("renders an aria-busy skeleton with 3 rows by default", () => {
      setLedgerQueryResult({ data: undefined, loading: true });

      const { container } = renderSidebar();

      const busyContainer = container.querySelector('[aria-busy="true"]');
      expect(busyContainer).toBeInTheDocument();
      expect(
        busyContainer?.querySelectorAll('[data-sidebar="menu-skeleton"]'),
      ).toHaveLength(3);
      // Real rows must not render while loading
      expect(screen.queryByTestId("ledger-item")).not.toBeInTheDocument();
    });

    it("keeps cached ledger rows visible with a refresh in progress", () => {
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger, viewerLedger] },
        loading: true,
      });

      const { container } = renderSidebar();

      expect(container.querySelector('[aria-busy="true"]')).toBeNull();
      expect(screen.getAllByTestId("ledger-item")).toHaveLength(2);
    });
  });

  describe("error state", () => {
    it("shows the error message and retries via refetch", async () => {
      const user = userEvent.setup();
      setLedgerQueryResult({
        data: undefined,
        loading: false,
        error: new Error("Network error"),
      });

      renderSidebar();

      expect(screen.getByText("Failed to Load Ledgers")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Retry" }));
      expect(mockRefetch).toHaveBeenCalledTimes(1);
    });
  });

  describe("empty state", () => {
    it("renders the shared EmptyState with icon, title and description", () => {
      setLedgerQueryResult({ data: { listLedgers: [] }, loading: false });

      const { container } = renderSidebar();

      expect(screen.getByText("No ledgers found")).toBeInTheDocument();
      expect(
        screen.getByText(
          "Create your first ledger to start tracking your finances.",
        ),
      ).toBeInTheDocument();
      // EmptyState renders the requested BookOpen icon
      expect(
        container.querySelector("svg.lucide-book-open"),
      ).toBeInTheDocument();
    });

    it("returns focus to the empty-state Create Ledger button", async () => {
      const user = userEvent.setup();
      setLedgerQueryResult({ data: { listLedgers: [] }, loading: false });

      renderSidebar();

      const opener = screen.getByTestId("empty-state-create-ledger-btn");
      screen.getByTestId("create-ledger-btn").focus();
      // Some browsers activate a button by pointer without focusing it.
      fireEvent.click(opener);

      expect(
        await screen.findByTestId("create-ledger-dialog"),
      ).toBeInTheDocument();
      expect(screen.getByText("Create New Ledger")).toBeInTheDocument();
      expect(
        screen.getByText(
          "Create a new Beancount ledger to start managing your finances.",
        ),
      ).toBeInTheDocument();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(opener).toHaveFocus());
    });
  });

  describe("populated rows", () => {
    it("renders visibility icons, names, and owner · meta lines", () => {
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger, viewerLedger] },
        loading: false,
      });

      renderSidebar();

      expect(screen.getAllByTestId("ledger-item")).toHaveLength(2);

      // Private ledger → Lock icon with accessible label
      const privateIcon = screen.getByRole("img", { name: "Private" });
      expect(privateIcon).toHaveClass("lucide-lock");

      // Public ledger → Globe icon with accessible label
      const publicIcon = screen.getByRole("img", { name: "Public" });
      expect(publicIcon).toHaveClass("lucide-globe");

      // Name line shows the name decoded from the ledger id
      expect(screen.getByText("personal")).toBeInTheDocument();
      expect(screen.getByText("shared-books")).toBeInTheDocument();

      // Meta line prefers the description
      expect(ledgerRow("personal")).toHaveAccessibleName(
        /^Private\s*personal alice\s*·\s*Household books$/,
      );
    });

    it("falls back to relative updatedAt in the meta line when description is missing", () => {
      setLedgerQueryResult({
        data: { listLedgers: [viewerLedger] },
        loading: false,
      });

      renderSidebar();

      expect(ledgerRow("shared-books")).toHaveAccessibleName(
        /^Public\s*shared-books bob\s*·\s*.* ago$/,
      );
    });

    it("isolates the sidebar description's direction and keeps the full tooltip and link name", async () => {
      const user = userEvent.setup();
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });
      renderSidebar("rtl");

      const description = screen.getByText("Household books");
      expect(description).toHaveAttribute("dir", "auto");
      expect(ledgerRow("personal")).toHaveAccessibleName(
        /^Private\s*personal alice\s*·\s*Household books$/,
      );

      await user.hover(description);
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "alice · Household books",
      );
    });

    it("isolates the ledger card description's direction in RTL", () => {
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });
      router = createDashboardRouter();
      render(
        <RouterContextProvider router={router}>
          <div dir="rtl">
            <DashboardPage />
          </div>
        </RouterContextProvider>,
      );

      const cards = screen.getByRole("region", { name: "Your Ledgers" });
      expect(within(cards).getByText("Household books")).toHaveAttribute(
        "dir",
        "auto",
      );
    });

    it("links to a ledger from the second catalog page on desktop and mobile home", async () => {
      const ledgers = Array.from({ length: 31 }, (_, index) => {
        const name = `ledger-${index + 1}`;
        return makeLedger({
          id: `alice/${name}`,
          name,
          fullName: `alice/${name}`,
        });
      });
      const readPage = vi.fn().mockResolvedValue({
        data: { listLedgers: ledgers.slice(30) },
      });
      setLedgerQueryResult({
        client: { query: readPage },
        data: { listLedgers: ledgers.slice(0, 30) },
        loading: false,
      });
      const desktopSidebar = renderSidebar();
      expect(
        await screen.findByRole("link", { name: /ledger-31/ }),
      ).toHaveAttribute("href", "/ledger/alice/ledger-31");
      desktopSidebar.unmount();
      router = createDashboardRouter();
      render(
        <RouterContextProvider router={router}>
          <DashboardPage />
        </RouterContextProvider>,
      );
      const cards = screen.getByRole("region", { name: "Your Ledgers" });
      expect(
        await within(cards).findByRole("link", { name: /ledger-31/ }),
      ).toHaveAttribute("href", "/ledger/alice/ledger-31");
    });

    it("shows the full name text in a tooltip on hover", async () => {
      const user = userEvent.setup();
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });

      renderSidebar();

      await user.hover(screen.getByText("personal"));

      const tooltip = await screen.findByRole("tooltip");
      expect(tooltip).toHaveTextContent("personal");
    });

    // w5/1238: each row is a link, so ⌘/Ctrl-click and middle-click open the
    // ledger in a new tab and leave the dashboard where it was.
    it("links each row to its ledger and leaves new-tab clicks to the browser", async () => {
      const user = userEvent.setup();
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger, viewerLedger] },
        loading: false,
      });

      renderSidebar();

      const row = ledgerRow("personal");
      expect(row).toHaveAttribute("href", "/ledger/alice/personal");
      expect(ledgerRow("shared-books")).toHaveAttribute(
        "href",
        "/ledger/bob/shared-books",
      );

      fireEvent.click(row, { metaKey: true });
      fireEvent.click(row, { ctrlKey: true });
      fireEvent.click(row, { button: 1 });
      expect(router.state.location.pathname).toBe("/ledger");

      await user.click(screen.getByText("personal"));
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/ledger/alice/personal"),
      );
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it("renders the settings dropdown only for ledgers with admin permission", () => {
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger, viewerLedger] },
        loading: false,
      });

      renderSidebar();

      const settingsButtons = screen.getAllByTestId("ledger-settings-btn");
      expect(settingsButtons).toHaveLength(1);

      // The single settings button belongs to the admin ledger's row
      const adminRow = screen.getByText("personal").closest("li");
      expect(adminRow).not.toBeNull();
      expect(
        within(adminRow as HTMLElement).getByTestId("ledger-settings-btn"),
      ).toBeInTheDocument();

      const viewerRow = screen.getByText("shared-books").closest("li");
      expect(viewerRow).not.toBeNull();
      expect(
        within(viewerRow as HTMLElement).queryByTestId("ledger-settings-btn"),
      ).not.toBeInTheDocument();
    });
  });

  describe("create ledger flow", () => {
    async function openDialogAndSubmit(name: string) {
      const user = userEvent.setup();
      await user.click(screen.getByTestId("create-ledger-btn"));

      const nameInput = await screen.findByLabelText("Ledger Name");
      await user.tripleClick(nameInput);
      await user.keyboard(name);
      await user.click(screen.getByTestId("ledger-form-submit"));
      return user;
    }
    it("creates the ledger, toasts, closes the dialog, and navigates to it", async () => {
      setLedgerQueryResult({ data: { listLedgers: [] }, loading: false });
      mockCreateMutation.mockResolvedValue({
        data: {
          createLedger: makeLedger({
            id: "alice/new-ledger",
            name: "new-ledger",
            fullName: "alice/new-ledger",
          }),
        },
      });

      renderSidebar();
      await openDialogAndSubmit("New Ledger");

      await waitFor(() => {
        expect(mockCreateMutation).toHaveBeenCalledWith({
          variables: {
            name: "new-ledger",
            description: undefined,
            private: true,
            requestId: expect.any(String),
          },
        });
      });

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith({
          to: "/ledger/alice/new-ledger",
        });
      });
      expect(toast.success).toHaveBeenCalledWith("Ledger created successfully");

      await waitFor(() => {
        expect(
          screen.queryByTestId("create-ledger-dialog"),
        ).not.toBeInTheDocument();
      });
    });

    it("opens the ledger of a create whose answer was lost, from a dialog opened again", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      setLedgerQueryResult({ data: { listLedgers: [] }, loading: false });
      mockCreateMutation
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValue({
          data: { createLedger: makeLedger({ id: "alice/new-ledger" }) },
        });

      renderSidebar();
      const user = await openDialogAndSubmit("New Ledger");
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "The server didn't confirm the new ledger. Choose Create Ledger again; it won't be created twice.",
        ),
      );
      expect(screen.getByLabelText("Ledger Name")).toHaveValue("New Ledger");

      await user.click(screen.getByRole("button", { name: "Cancel" }));
      await user.click(await screen.findByRole("button", { name: "Discard" }));
      await openDialogAndSubmit("New Ledger");
      await waitFor(() =>
        expect(mockNavigate).toHaveBeenCalledWith({
          to: "/ledger/alice/new-ledger",
        }),
      );
      const [first, second] = mockCreateMutation.mock.calls.map(
        ([{ variables }]) => variables.requestId,
      );
      expect(second).toBe(first);
      consoleError.mockRestore();
    });

    it("shows an error toast and does not navigate when creation fails", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      setLedgerQueryResult({ data: { listLedgers: [] }, loading: false });
      mockCreateMutation.mockRejectedValue(new Error("boom"));

      renderSidebar();
      await openDialogAndSubmit("New Ledger");

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalled();
      });
      expect(mockNavigate).not.toHaveBeenCalled();
      // Dialog stays open so the user can fix and retry
      expect(screen.getByTestId("create-ledger-dialog")).toBeInTheDocument();

      consoleError.mockRestore();
    });
  });

  it.each([
    ["", ""],
    ["  Revised description  ", "Revised description"],
  ])("saves the edit dialog description %j as %j", async (draft, saved) => {
    const user = userEvent.setup();
    setLedgerQueryResult({
      data: { listLedgers: [adminLedger] },
      loading: false,
    });
    mockUpdateMutation.mockResolvedValue({
      data: { updateLedger: { ...adminLedger, description: saved } },
    });
    renderSidebar();
    await user.click(screen.getByTestId("ledger-settings-btn"));
    await user.click(
      await screen.findByRole("menuitem", { name: "Edit Ledger" }),
    );
    const description = await screen.findByLabelText("Description (Optional)");
    await user.clear(description);
    if (draft) await user.type(description, draft);
    await user.click(screen.getByTestId("ledger-form-submit"));

    expect(mockUpdateMutation).toHaveBeenCalledWith({
      variables: { ledgerId: adminLedger.id, description: saved },
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Edit Ledger Settings" }),
      ).toBeNull(),
    );
  });

  /**
   * Create Ledger closed on one Escape with a typed name and description, and
   * Escape during the create dismissed it before the ledger existed (w2/134).
   * Edit Ledger Settings shares the form, so it asks the same way.
   */
  describe("ledger dialogs ask before discarding what was typed", () => {
    const confirm = () =>
      screen.queryByRole("dialog", { name: "Discard what you typed?" });
    const createDialog = () =>
      screen.queryByRole("dialog", { name: "Create New Ledger" });
    const ledgerName = () => screen.getByLabelText("Ledger Name");
    const description = () => screen.getByLabelText("Description (Optional)");

    async function openCreate(user: ReturnType<typeof userEvent.setup>) {
      setLedgerQueryResult({ data: { listLedgers: [] }, loading: false });
      renderSidebar();
      await user.click(screen.getByTestId("create-ledger-btn"));
      // The suggested name is filled in for the reader, not typed by them.
      await waitFor(() => expect(ledgerName()).toHaveValue("my-book"));
    }

    it.each(["Escape", "Close", "Cancel"])(
      "returns focus to the sidebar Create Ledger button after %s",
      async (exit) => {
        const user = userEvent.setup();
        await openCreate(user);
        if (exit === "Escape") await user.keyboard("{Escape}");
        else await user.click(screen.getByRole("button", { name: exit }));
        await waitFor(() => expect(createDialog()).toBeNull());
        expect(confirm()).toBeNull();
        await waitFor(() =>
          expect(screen.getByTestId("create-ledger-btn")).toHaveFocus(),
        );
      },
    );

    it("closes at once when a changed name is put back to the suggestion", async () => {
      const user = userEvent.setup();
      await openCreate(user);
      await user.type(ledgerName(), "-draft");
      await user.tripleClick(ledgerName());
      await user.keyboard("my-book");
      await user.keyboard("{Escape}");
      await waitFor(() => expect(createDialog()).toBeNull());
      expect(confirm()).toBeNull();
    });

    // Focus goes back to where it was when leaving was asked for.
    it.each([
      [
        "Escape",
        async (user: ReturnType<typeof userEvent.setup>) =>
          user.keyboard("{Escape}"),
        description,
      ],
      [
        "Close",
        async (user: ReturnType<typeof userEvent.setup>) =>
          user.click(screen.getByRole("button", { name: /^close$/i })),
        () => screen.getByRole("button", { name: /^close$/i }),
      ],
      [
        "Cancel",
        async (user: ReturnType<typeof userEvent.setup>) =>
          user.click(screen.getByRole("button", { name: "Cancel" })),
        () => screen.getByRole("button", { name: "Cancel" }),
      ],
      [
        "an outside click",
        // Radix dismisses on a pointerdown outside its content; the page
        // behind a modal has pointer-events: none, so dispatch it directly.
        async () => {
          fireEvent.pointerDown(
            screen.getByRole("link", {
              name: "Go to dashboard",
              hidden: true,
            }),
          );
        },
        description,
      ],
    ])(
      "asks before Create Ledger closes on %s, and Keep editing keeps the draft",
      async (_exit, leave, focusTarget) => {
        const user = userEvent.setup();
        await openCreate(user);
        await user.tripleClick(ledgerName());
        await user.keyboard("qa-draft-guard");
        await user.type(description(), "Household books");

        await leave(user);
        expect(
          await screen.findByRole("dialog", {
            name: "Discard what you typed?",
          }),
        ).toBeVisible();
        await user.click(screen.getByRole("button", { name: "Keep editing" }));

        await waitFor(() => expect(confirm()).toBeNull());
        expect(ledgerName()).toHaveValue("qa-draft-guard");
        expect(description()).toHaveValue("Household books");
        await waitFor(() => expect(focusTarget()).toHaveFocus());
      },
    );

    it("closes Create Ledger once the reader chooses Discard, and reopens fresh", async () => {
      const user = userEvent.setup();
      await openCreate(user);
      await user.type(description(), "Household books");
      await user.keyboard("{Escape}");
      await user.click(await screen.findByRole("button", { name: "Discard" }));
      await waitFor(() => expect(createDialog()).toBeNull());
      expect(mockCreateMutation).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.getByTestId("create-ledger-btn")).toHaveFocus(),
      );

      await user.click(screen.getByTestId("create-ledger-btn"));
      await waitFor(() => expect(description()).toHaveValue(""));
    });

    it("holds Escape while the ledger is being created, then closes without asking", async () => {
      const user = userEvent.setup();
      let finish: (value: unknown) => void = () => {};
      mockCreateMutation.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      await openCreate(user);
      await user.type(description(), "Household books");
      await user.click(screen.getByTestId("ledger-form-submit"));
      await waitFor(() => expect(mockCreateMutation).toHaveBeenCalledTimes(1));

      // The create is in flight: the draft is locked and stays in front.
      expect(description()).toBeDisabled();
      expect(screen.getByRole("button", { name: /^close$/i })).toBeDisabled();
      await user.keyboard("{Escape}");
      expect(createDialog()).toBeVisible();
      expect(confirm()).toBeNull();

      // A second submit sends nothing while the first is pending.
      fireEvent.submit(description().closest("form") as HTMLFormElement);
      expect(mockCreateMutation).toHaveBeenCalledTimes(1);

      finish({
        data: {
          createLedger: makeLedger({
            id: "alice/my-book",
            name: "my-book",
            fullName: "alice/my-book",
          }),
        },
      });
      await waitFor(() => expect(createDialog()).toBeNull());
      expect(confirm()).toBeNull();
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/ledger/alice/my-book",
      });
    });

    it("asks before Edit Ledger Settings discards a changed description", async () => {
      const user = userEvent.setup();
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });
      renderSidebar();
      const editDialog = () =>
        screen.queryByRole("dialog", { name: "Edit Ledger Settings" });
      const openEdit = async () => {
        await user.click(screen.getByTestId("ledger-settings-btn"));
        await user.click(
          await screen.findByRole("menuitem", { name: "Edit Ledger" }),
        );
        expect(await screen.findByLabelText("Ledger Name")).toHaveValue(
          "Personal",
        );
      };

      // Untouched settings close at once.
      await openEdit();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(editDialog()).toBeNull());
      expect(confirm()).toBeNull();

      await openEdit();
      await user.type(description(), " and savings");
      await user.keyboard("{Escape}");
      expect(
        await screen.findByRole("dialog", { name: "Discard what you typed?" }),
      ).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Keep editing" }));
      await waitFor(() => expect(confirm()).toBeNull());
      expect(description()).toHaveValue("Household books and savings");

      await user.click(screen.getByRole("button", { name: "Cancel" }));
      await user.click(await screen.findByRole("button", { name: "Discard" }));
      await waitFor(() => expect(editDialog()).toBeNull());
      expect(mockUpdateMutation).not.toHaveBeenCalled();
    });
  });

  describe("accessibility", () => {
    it("gives the home control an accessible name and a decorative logo", () => {
      setLedgerQueryResult({ data: { listLedgers: [] }, loading: false });

      renderSidebar();

      // A link, so it opens in a new tab like the ledger layout's (w5/1238).
      const homeLink = screen.getByRole("link", {
        name: "Go to dashboard",
      });
      expect(homeLink).toHaveAttribute("href", "/ledger");
      expect(homeLink.querySelector("img")).toHaveAttribute("alt", "");
    });

    it("keeps the settings trigger out of the row navigation link", () => {
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });

      renderSidebar();

      // No interactive element is nested inside the row link
      const rowLink = ledgerRow("personal");
      expect(rowLink).not.toBeNull();
      expect(within(rowLink).queryByRole("button")).not.toBeInTheDocument();

      // The settings trigger is a sibling within the same list item
      const row = screen.getByText("personal").closest("li");
      expect(
        within(row as HTMLElement).getByTestId("ledger-settings-btn"),
      ).toBeInTheDocument();
    });

    it("puts no extra tab stop between the row link and its settings action", async () => {
      const user = userEvent.setup();
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });

      renderSidebar();

      // The truncation tooltips must not make the row's text focusable
      ledgerRow("personal").focus();
      await user.tab();

      expect(document.activeElement).toBe(
        screen.getByTestId("ledger-settings-btn"),
      );
    });

    it("gives the icon-only settings trigger an accessible name and a 24px target", () => {
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });

      renderSidebar();

      const trigger = screen.getByRole("button", {
        name: "Settings for personal",
      });
      expect(trigger).toHaveAttribute("title", "Settings for personal");
      expect(trigger.className).toContain("h-6");
      expect(trigger.className).toContain("w-6");
    });

    it("gives two admin rows distinct ledger-specific settings names", () => {
      setLedgerQueryResult({
        data: {
          listLedgers: [
            adminLedger,
            makeLedger({
              id: "alice/team-books",
              name: "Team Books",
              fullName: "alice/team-books",
            }),
          ],
        },
        loading: false,
      });

      renderSidebar();

      const personal = screen.getByRole("button", {
        name: "Settings for personal",
      });
      const team = screen.getByRole("button", {
        name: "Settings for team-books",
      });
      expect(personal).toHaveAttribute("title", "Settings for personal");
      expect(team).toHaveAttribute("title", "Settings for team-books");
      expect(screen.getAllByTestId("ledger-settings-btn")).toHaveLength(2);
      expect(personal.closest("li")).toContainElement(
        screen.getByText("personal"),
      );
      expect(team.closest("li")).toContainElement(
        screen.getByText("team-books"),
      );
    });

    it("navigates to the ledger when the row is activated by keyboard", async () => {
      const user = userEvent.setup();
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });

      renderSidebar();

      ledgerRow("personal").focus();
      await user.keyboard("{Enter}");

      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/ledger/alice/personal"),
      );
    });

    it("opens the settings dropdown by keyboard", async () => {
      const user = userEvent.setup();
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });

      renderSidebar();

      screen.getByTestId("ledger-settings-btn").focus();
      await user.keyboard("{Enter}");

      expect(
        await screen.findByRole("menuitem", { name: "Edit Ledger" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("menuitem", { name: "Delete Ledger" }),
      ).toBeInTheDocument();
    });
  });

  describe("delete ledger flow", () => {
    async function openDeleteDialog(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByTestId("ledger-settings-btn"));
      await user.click(await screen.findByTestId("delete-ledger-menu-item"));
    }

    it("announces the irreversible consequence and focuses the safe action", async () => {
      const user = userEvent.setup();
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });

      renderSidebar();
      await openDeleteDialog(user);

      const dialog = await screen.findByRole("alertdialog");
      expect(dialog).toHaveAccessibleName("Delete Ledger");
      expect(dialog).toHaveAccessibleDescription(
        'Are you sure you want to delete "Personal"? This action cannot be undone.',
      );

      // Initial focus lands on the safe (cancel) action, not Delete
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
      });
    });

    // w31-routine/775: the ledger's banks end with it.
    it("says where else a bank of the ledger may stop", async () => {
      const user = userEvent.setup();
      const mutate = vi.fn().mockResolvedValue({
        data: {
          deleteLedger: {
            preview: {
              banksElsewhere: [
                { institutionName: "Citi", alsoConnectedTo: ["alice/side"] },
              ],
            },
          },
        },
      });
      const useClient = vi.mocked(apolloClient.useApolloClient);
      const shared = useClient.getMockImplementation()!;
      onTestFinished(() => void useClient.mockImplementation(shared));
      const client = { mutate } as never;
      useClient.mockReturnValue(client);
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });

      renderSidebar();
      await openDeleteDialog(user);

      const dialog = await screen.findByRole("alertdialog");
      await waitFor(() =>
        expect(dialog).toHaveAccessibleDescription(
          /cannot be undone\. Citi is also connected to \u2068alice\/side\u2069\. It may stop there too/,
        ),
      );
      expect(mutate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          mutation: PreviewDeleteLedgerDocument,
          variables: { ledgerId: adminLedger.id },
        }),
      );
      expect(mockDeleteMutation).not.toHaveBeenCalled();
    });

    it("deletes the ledger on confirm and closes the dialog", async () => {
      const user = userEvent.setup();
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });
      mockDeleteMutation.mockResolvedValue({
        data: {
          deleteLedger: {
            __typename: "DeleteLedgerResponse",
            ledgerId: "alice/personal",
          },
        },
      });

      renderSidebar();
      await openDeleteDialog(user);

      await user.click(screen.getByTestId("delete-ledger-confirm-btn"));

      await waitFor(() => {
        expect(mockDeleteMutation).toHaveBeenCalledWith({
          variables: { ledgerId: "alice/personal" },
        });
      });
      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(toast.success).toHaveBeenCalledWith("Ledger deleted successfully");
    });

    it("Escape closes the dialog without deleting and returns focus to the trigger", async () => {
      const user = userEvent.setup();
      setLedgerQueryResult({
        data: { listLedgers: [adminLedger] },
        loading: false,
      });

      renderSidebar();

      // Open the dialog by keyboard so Radix captures the trigger as the
      // focus-restore target: Enter opens the menu, ArrowDown reaches Delete.
      const trigger = screen.getByTestId("ledger-settings-btn");
      trigger.focus();
      await user.keyboard("{Enter}");
      await user.keyboard("{ArrowDown}");
      await user.keyboard("{Enter}");
      await screen.findByRole("alertdialog");

      await user.keyboard("{Escape}");

      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(mockDeleteMutation).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(trigger).toHaveFocus();
      });
    });
  });

  it("exposes a labelled Dashboard navigation landmark", () => {
    setLedgerQueryResult({
      data: { listLedgers: [adminLedger] },
      loading: false,
    });

    renderSidebar();

    expect(
      screen.getByRole("navigation", { name: "Dashboard" }),
    ).toBeInTheDocument();
  });
});
