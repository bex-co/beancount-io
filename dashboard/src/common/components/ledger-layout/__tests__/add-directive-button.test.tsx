import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  retainSearchParams,
  RouterProvider,
  useParams,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Sidebar,
  SidebarMenu,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/common/components/ui/sidebar";
import { journalActionSearchSchema } from "@/common/lib/ledger-action-search";
import { ledgerFilterSearchSchema } from "@/common/lib/ledger-search-params";
import { NewDirectiveDialog } from "@/features/journal/components/new-directive-dialog";
import { settleDeferredUnmount } from "@/test/settle-deferred-unmount";
import { matchesViewport } from "@/test/viewport-media";
import { AddDirectiveButton } from "../add-directive-button";
import { ImportDropdown } from "../import-dropdown";

const filters = "&account=Assets&filter=coffee&time=2026";
let canWrite = true;

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite }),
}));
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useLedgerWriteRefresh: () => vi.fn(),
}));
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: vi.fn() }),
}));
vi.mock(
  "@/features/journal/components/new-directive-dialog/balance-form",
  () => ({
    BalanceForm: () => null,
  }),
);
vi.mock("@/features/journal/components/new-directive-dialog/note-form", () => ({
  NoteForm: () => null,
}));
vi.mock(
  "@/features/journal/components/new-directive-dialog/open-account-form",
  () => ({
    OpenAccountForm: () => null,
  }),
);
vi.mock(
  "@/features/journal/components/new-directive-dialog/transaction-form",
  () => ({
    TransactionForm: ({
      onDirtyChange,
    }: {
      onDirtyChange: (dirty: boolean) => void;
    }) => (
      <label data-transaction-payee>
        Payee
        <input onChange={(event) => onDirtyChange(event.target.value !== "")} />
      </label>
    ),
  }),
);

const sidebarAction = () =>
  screen.getByRole("link", { name: "Add new journal entry" });
const newEntryLink = () => screen.getByRole("link", { name: "New Entry" });
const sidebarOpener = () =>
  screen.getByRole("button", { name: "Toggle Sidebar" });
const drawer = () =>
  document.querySelector('[data-mobile="true"][data-sidebar="sidebar"]');

async function setup(
  url: string,
  {
    narrow = false,
    targetLedger,
  }: { narrow?: boolean; targetLedger?: string } = {},
) {
  vi.stubGlobal("innerWidth", narrow ? 390 : 1440);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matchesViewport(query),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const root = createRootRoute();
  const ledger = createRoute({
    getParentRoute: () => root,
    path: "ledger/$ledgerOwner/$ledgerName",
    validateSearch: (search) => ledgerFilterSearchSchema.parse(search),
    search: {
      middlewares: [retainSearchParams(["account", "filter", "time"])],
    },
    component: function Layout() {
      const { ledgerOwner, ledgerName } = useParams({ strict: false });
      return (
        <SidebarProvider>
          <Sidebar>
            <SidebarMenu onClick={rowClick}>
              <SidebarMenuItem>
                <AddDirectiveButton
                  ledgerId={targetLedger ?? `${ledgerOwner}/${ledgerName}`}
                />
              </SidebarMenuItem>
            </SidebarMenu>
          </Sidebar>
          <SidebarTrigger />
          <ImportDropdown />
          <Outlet />
        </SidebarProvider>
      );
    },
  });
  const journal = createRoute({
    getParentRoute: () => ledger,
    path: "journal",
    validateSearch: (search) => journalActionSearchSchema.parse(search),
    component: function Journal() {
      const { ledgerOwner, ledgerName } = journal.useParams();
      const { action, directive } = journal.useSearch();
      const navigate = journal.useNavigate();
      const trigger = useRef<HTMLAnchorElement>(null);
      return (
        <>
          <Link
            to="/ledger/$ledgerOwner/$ledgerName/journal"
            params={{ ledgerOwner, ledgerName }}
            ref={trigger}
          >
            New Entry
          </Link>
          <NewDirectiveDialog
            open={action === "new-entry" && canWrite}
            activeTab={directive ?? "transaction"}
            ledgerId={`${ledgerOwner}/${ledgerName}`}
            onActiveTabChange={() => {}}
            onOpenChange={(open) => {
              if (open) return;
              void navigate({
                search: (previous) => ({
                  ...previous,
                  action: undefined,
                  directive: undefined,
                }),
                replace: true,
                ignoreBlocker: true,
              });
            }}
            returnFocusRef={trigger}
          />
        </>
      );
    },
  });
  const account = createRoute({
    getParentRoute: () => ledger,
    path: "account/$account",
    validateSearch: (search: Record<string, unknown>) => ({
      offset: typeof search.offset === "number" ? search.offset : undefined,
    }),
    component: () => <h1>Account Journal</h1>,
  });
  const overview = createRoute({
    getParentRoute: () => ledger,
    path: "/",
    component: () => <h1>Overview</h1>,
  });
  const rowClick = vi.fn();
  const router = createRouter({
    routeTree: root.addChildren([
      ledger.addChildren([journal, account, overview]),
    ]),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
  return { router, rowClick, user: userEvent.setup() };
}

async function activate(user: ReturnType<typeof userEvent.setup>, via: string) {
  if (via === "sidebar") {
    await user.click(sidebarAction());
  } else {
    await user.click(
      screen.getByRole("button", { name: "Import", exact: true }),
    );
    await user.click(await screen.findByText("Add an entry"));
  }
  await screen.findByRole("dialog", { name: "New Entry" });
}

describe("New Entry from the ledger navigation", () => {
  beforeEach(() => {
    canWrite = true;
    return () => vi.unstubAllGlobals();
  });

  it.each(["sidebar", "Import"])(
    "keeps the current Journal page and filters from %s",
    async (via) => {
      const { router, rowClick, user } = await setup(
        `/ledger/alice/books/journal?offset=120${filters}`,
      );
      await screen.findByRole("link", { name: "New Entry" });
      await activate(user, via);
      const journalPage = {
        offset: 120,
        account: "Assets",
        filter: "coffee",
        time: 2026,
      };
      expect(router.state.location.search).toMatchObject({
        ...journalPage,
        action: "new-entry",
        directive: "transaction",
      });
      expect(rowClick).not.toHaveBeenCalled();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(newEntryLink()).toHaveFocus());
      expect(router.state.location.search).toMatchObject(journalPage);
      expect(router.state.location.search).not.toHaveProperty("action");
    },
  );

  it.each(["sidebar", "Import"])(
    "opens the first Journal page from an account's page two via %s",
    async (via) => {
      const { router, user } = await setup(
        `/ledger/alice/books/account/Assets?offset=20${filters}`,
      );
      await screen.findByRole("heading", { name: "Account Journal" });
      await activate(user, via);
      expect(router.state.location.pathname).toBe(
        "/ledger/alice/books/journal",
      );
      expect(router.state.location.search).not.toHaveProperty("offset");
      expect(router.state.location.search).toMatchObject({
        account: "Assets",
        filter: "coffee",
        time: 2026,
      });
    },
  );

  it("does not carry a Journal page to another ledger", async () => {
    const { router, user } = await setup(
      "/ledger/alice/books/journal?offset=120",
      { targetLedger: "bea/testing" },
    );
    await screen.findByRole("link", { name: "New Entry" });
    await activate(user, "sidebar");
    expect(router.state.location.pathname).toBe("/ledger/bea/testing/journal");
    expect(router.state.location.search).not.toHaveProperty("offset");
  });

  it.each(["untouched", "discarded"])(
    "hands focus from the mobile sidebar to New Entry and back to the Journal when %s",
    async (closing) => {
      const { router, user } = await setup(
        "/ledger/alice/books/journal?offset=120",
        { narrow: true },
      );
      await screen.findByRole("link", { name: "New Entry" });
      await user.click(sidebarOpener());
      expect(drawer()).toBeInTheDocument();
      await activate(user, "sidebar");
      await waitFor(() => expect(drawer()).not.toBeInTheDocument());
      const payee = screen.getByRole("textbox", { name: "Payee" });
      expect(payee).toHaveFocus();
      await act(async () => {
        if (closing === "discarded") {
          fireEvent.change(payee, { target: { value: "Unsaved" } });
        }
        fireEvent.keyDown(payee, { key: "Escape" });
        await settleDeferredUnmount();
      });
      if (closing === "discarded") {
        const discard = await screen.findByRole("button", { name: /discard/i });
        await act(async () => {
          fireEvent.click(discard);
          await settleDeferredUnmount();
        });
      }
      await waitFor(() => expect(newEntryLink()).toHaveFocus());
      expect(drawer()).not.toBeInTheDocument();
      expect(router.state.location.search).toEqual({ offset: 120 });
    },
  );

  it("is hidden from read-only users", async () => {
    canWrite = false;
    await setup("/ledger/alice/books/");
    await screen.findByRole("heading", { name: "Overview" });
    expect(
      screen.queryByRole("link", { name: "Add new journal entry" }),
    ).not.toBeInTheDocument();
  });
});
