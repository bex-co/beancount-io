import {
  ApolloClient,
  ApolloLink,
  CombinedGraphQLErrors,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import type { SelectionSetNode } from "graphql";
import type { ReactNode } from "react";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useApolloCacheClear } from "@/common/hooks/use-apollo-cache";
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import LedgerErrorsPage from "@/features/ledger-data/errors";
import LedgerEventsPage from "@/features/ledger-data/events";
import LedgerDirectoryPage from "@/features/ledger-editor/directory-browse";
import LedgerFilePage from "@/features/ledger-editor/file-editor";
import { LedgerLayout } from "../index";

/**
 * w31-routine/696. After a Refresh that failed, the Files tree and the
 * sidebar's counts stayed old with nothing said, and Try Again did not read
 * them. The sidebar is on every ledger page, so a count that never loaded
 * must stay silent. These cases use the real layout, sidebar, pages, Refresh,
 * queries and toaster; the editor and unrelated chrome are stubbed.
 */

vi.mock("@/common/components/billing/failed-renewal-banner", () => ({
  FailedRenewalBanner: () => null,
}));
vi.mock("@/common/components/billing/billing-status-banner", () => ({
  BillingStatusBanner: () => null,
}));
vi.mock("../limit-refusal-reader-provider", () => ({
  LimitRefusalReaderProvider: ({ children }: { children: ReactNode }) =>
    children,
}));
vi.mock("../ledger-layout-background-queries", () => ({
  LedgerLayoutBackgroundQueries: () => null,
}));
vi.mock("../layout-header", () => ({
  LayoutHeader: function LayoutHeader() {
    const clear = useApolloCacheClear();
    return (
      <button type="button" onClick={() => clear({ refetchActive: true })}>
        Refresh
      </button>
    );
  },
}));
vi.mock("../ledger-switcher", () => ({ LedgerSwitcher: () => null }));
vi.mock("../directive-usage-indicator.tsx", () => ({
  DirectiveUsageIndicator: () => null,
}));
vi.mock("../go-to-account.tsx", () => ({ AccountCombobox: () => null }));
vi.mock("@/common/components/authenticated", () => ({
  Authenticated: () => null,
}));
vi.mock("@/common/components/ledger-permission/write", () => ({
  LedgerWritePermission: () => null,
}));
vi.mock(
  "@/features/ledger-editor/directory-browse/components/ledger-clone-url-menu",
  () => ({ default: () => null }),
);
vi.mock(
  "@/features/ledger-editor/shared/hooks/use-beancount-suggestions",
  () => ({ useBeancountSuggestions: () => [] }),
);
vi.mock(
  "@/features/ledger-editor/file-editor/components/ledger-file-view/file-content-view",
  () => ({
    FileContentView: ({ errors }: { errors: unknown[] }) => (
      <output aria-label="Marked lines">{errors.length}</output>
    ),
  }),
);

const LEDGER = "/ledger/alice/books";
const FILE = "files/blob/main/2026/card.bean";
const FOLDER = "files/tree/main/2026";
const COUNTS = ["GetLedgerErrors", "GetLedgerEvents"];
const LISTINGS = ["GetLedgerDirContent", "GetLedgerDirContent 2026"];

const entry = (path: string, type = "file") => ({
  __typename: "LedgerFileContent" as const,
  name: path.split("/").at(-1)!,
  path,
  type,
  sha: `synthetic-${path}`,
  size: 42,
  encoding: "base64",
  content: null,
  lastCommitSha: null,
  lastAuthorDate: null,
  lastCommitterDate: null,
});

/** `values`, with null for each other field that a query selects. */
function fill(
  selected: SelectionSetNode,
  values: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    selected.selections.flatMap((field) => {
      if (field.kind !== "Field") return [];
      const name = field.name.value;
      const value = values[name] ?? null;
      const inner = field.selectionSet;
      if (!inner || !value) return [[name, value]];
      const one = (item: unknown) =>
        fill(inner, item as Record<string, unknown>);
      return [[name, Array.isArray(value) ? value.map(one) : one(value)]];
    }),
  );
}

const initialServer = () => ({
  folders: {
    "": [entry("2026", "dir"), entry("main.bean")],
    "2026": [entry("2026/card.bean")],
  } as Record<string, ReturnType<typeof entry>[]>,
  errors: 1,
  events: 1,
  /** The reads that fail, by the names in `reads`. */
  failing: [] as string[],
  failure: new TypeError("Failed to fetch") as Error,
  /** The reads of folders that are gone. */
  gone: [] as string[],
  reads: [] as string[],
  pending: 0,
});
const server = initialServer();

const refusal = (code: string) =>
  new CombinedGraphQLErrors({
    errors: [{ message: "refused", extensions: { code } }],
  });

/** What another writer adds after the page was read. */
function changeLedger() {
  server.folders[""] = [...server.folders[""], entry("added.bean")];
  server.folders["2026"] = [...server.folders["2026"], entry("2026/new.bean")];
  server.errors = 3;
  server.events = 2;
}

function answer(name: string, variables: Record<string, unknown>) {
  switch (name) {
    case "GetLedger":
      return {
        getLedger: {
          __typename: "Ledger",
          id: "1",
          name: "books",
          fullName: variables.ledgerId,
          options: { operatingCurrency: ["USD"] },
          favaOptions: { upcomingEvents: 7, conversionCurrencies: [] },
        },
      };
    case "GetLedgerErrors":
      return {
        getLedgerErrors: Array.from({ length: server.errors }, (_, i) => ({
          __typename: "BeancountError",
          filename: "2026/card.bean",
          lineno: i + 1,
          message: "Transaction does not balance",
        })),
      };
    case "GetLedgerEvents":
      return {
        getLedgerEvents: Array.from({ length: server.events }, (_, i) => ({
          __typename: "Event",
          date: todayIsoDate(),
          type: "location",
          description: `Place ${i}`,
        })),
      };
    case "GetLedgerDirContent":
      return {
        getLedgerDirContent:
          server.folders[(variables.dirPath as string) ?? ""],
      };
    case "GetLedgerFile":
      return {
        getLedgerFile: { ...entry(String(variables.path)), content: "" },
      };
    default:
      return {};
  }
}

let client: ApolloClient;

/** Every read was answered, with those that its answer started. */
async function settle() {
  for (let quiet = 0; quiet < 5; quiet = server.pending ? 0 : quiet + 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

async function open(path: string) {
  const root = createRootRoute({ component: Outlet });
  const ledger = createRoute({
    getParentRoute: () => root,
    path: "ledger/$ledgerOwner/$ledgerName",
    component: LedgerLayout,
  });
  const page = (path: string, component: () => ReactNode) =>
    createRoute({ getParentRoute: () => ledger, path, component });
  const router = createRouter({
    routeTree: root.addChildren([
      ledger.addChildren([
        page("files/blob/$branch/$", LedgerFilePage),
        page("files/tree/$branch/$", LedgerDirectoryPage),
        page("errors", LedgerErrorsPage),
        page("events", LedgerEventsPage),
        page("journal", () => <h1>Journal</h1>),
        page("accounts", () => <h1>Accounts</h1>),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [`${LEDGER}/${path}`] }),
  });
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
      <Toaster />
    </ApolloProvider>,
  );
  await screen.findByRole("button", { name: "Refresh" });
  await settle();
  return router;
}

const refresh = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await settle();
};
const toasts = () =>
  document.querySelectorAll<HTMLElement>("[data-sonner-toast]");
/** Presses Try Again in the only toast, and answers the reads it made. */
async function tryAgain() {
  expect(toasts()).toHaveLength(1);
  server.reads = [];
  fireEvent.click(
    within(toasts()[0]).getByRole("button", { name: "Try Again" }),
  );
  await settle();
  // Events asks for the same list as the sidebar in its own words.
  return [...new Set(server.reads)].sort();
}
const toastLeaves = () => waitFor(() => expect(toasts()).toHaveLength(0));

const tree = () =>
  screen
    .getAllByRole("treeitem")
    .map((item) => item.querySelector("[dir=auto]")?.textContent);
const markedLines = () =>
  screen.getByRole("status", { name: "Marked lines" }).textContent;
/** The errors and the events of the next days, as the sidebar adds them up. */
const sidebarCount = () =>
  screen.getByRole("button", { name: /^Status/ }).closest("li")?.textContent;

beforeEach(() => {
  Object.assign(server, initialServer());
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName = "", query, variables }) =>
        new Observable((observer) => {
          const read = [operationName, variables.dirPath]
            .filter(Boolean)
            .join(" ");
          server.reads.push(read);
          server.pending += 1;
          // The ledger's root answers last, so what is under it is still on
          // screen when the read of a deleted folder is refused.
          const delay = read === "GetLedgerDirContent" ? 20 : 0;
          setTimeout(() => {
            server.pending -= 1;
            if (server.gone.includes(read)) {
              observer.error(refusal("NOT_FOUND"));
              return;
            }
            if (server.failing.includes(read)) {
              observer.error(server.failure);
              return;
            }
            const [definition] = query.definitions;
            if (definition.kind !== "OperationDefinition") return;
            observer.next({
              data: fill(
                definition.selectionSet,
                answer(operationName, variables),
              ),
            });
            observer.complete();
          }, delay);
        }),
    ),
  });
  // sonner follows the system colour scheme through matchMedia.
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("min-width"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});
afterEach(async () => {
  toast.dismiss();
  await toastLeaves();
  cleanup();
  client.stop();
  vi.unstubAllGlobals();
});

describe("a Refresh that fails", () => {
  it("shows one toast for the Files tree and the error marks, and Try Again reads them", async () => {
    await open(FILE);
    changeLedger();
    server.failing = [...COUNTS, ...LISTINGS];
    await refresh();
    expect(tree()).toEqual(["2026", "card.bean", "main.bean"]);
    expect(markedLines()).toBe("1");

    server.failing = [];
    expect(await tryAgain()).toEqual([...LISTINGS, ...COUNTS]);
    expect(tree()).toEqual([
      "2026",
      "card.bean",
      "new.bean",
      "added.bean",
      "main.bean",
    ]);
    expect(markedLines()).toBe("3");
    await toastLeaves();
  });

  it.each(COUNTS)(
    "says so when only the sidebar's %s is old, and Try Again reads it",
    async (read) => {
      await open("journal");
      expect(sidebarCount()).toBe("Status2");
      changeLedger();
      server.failing = [read];
      await refresh();

      server.failing = [];
      expect(await tryAgain()).toEqual([read]);
      expect(sidebarCount()).toBe("Status5");
      await toastLeaves();
    },
  );

  // Try Again in the toast is the tree's or the sidebar's too. A page that
  // had dropped its rows would go on saying that they failed to load.
  it.each([
    [FOLDER, "GetLedgerDirContent 2026", "link", /^card\.bean/],
    ["errors", "GetLedgerErrors", "row", /Transaction does not balance/],
    ["events", "GetLedgerEvents", "row", /Place 0/],
  ])("keeps the rows of %s", async (path, read, role, name) => {
    await open(path);
    const row = within(screen.getByRole("main")).getByRole(role, { name });
    server.failing = [read];
    await refresh();
    expect(row).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();

    server.failing = [];
    expect(await tryAgain()).toEqual([read]);
    expect(row).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    await toastLeaves();
  });

  it("does not go on saying that the ledger has no errors", async () => {
    server.errors = 0;
    await open("errors");
    expect(screen.getByText("No Errors Found")).toBeInTheDocument();
    server.failing = ["GetLedgerErrors"];
    await refresh();
    expect(screen.queryByText("No Errors Found")).toBeNull();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    server.failing = [];
    await tryAgain();
    expect(screen.getByText("No Errors Found")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    await toastLeaves();
  });

  it.each([
    ["the connection is down", new TypeError("Failed to fetch")],
    ["the reader has lost access", refusal("FORBIDDEN")],
  ])("shows one toast when %s", async (_, failure) => {
    await open(FILE);
    server.failure = failure;
    server.failing = ["GetLedger", "GetLedgerFile", ...COUNTS, ...LISTINGS];
    await refresh();
    expect(toasts()).toHaveLength(1);
  });

  it("does not report a folder that was deleted elsewhere", async () => {
    await open(FOLDER);
    server.folders[""] = [entry("main.bean")];
    server.failure = refusal("NOT_FOUND");
    server.failing = ["GetLedgerDirContent 2026"];
    await refresh();
    expect(tree()).toEqual(["main.bean"]);
    expect(toasts()).toHaveLength(0);
  });
});

/**
 * w31-routine/729. The tree said "Failed to load directory contents" for a
 * folder that is gone too, with a Try Again that could not succeed.
 */
describe("a folder that is gone", () => {
  const [ROOT, YEAR] = LISTINGS;
  const GONE = "Folder not found: 2026";
  const files = () => screen.getByRole("tree", { name: "Files" });

  it("says so in its row, with nothing to try again", async () => {
    server.gone = [YEAR];
    await open(FILE);
    expect(within(files()).getByRole("alert")).toHaveTextContent(GONE);
    expect(within(files()).queryByRole("button")).toBeNull();
    expect(toasts()).toHaveLength(0);

    // Another read's Try Again leaves it alone.
    server.failing = ["GetLedgerErrors"];
    await refresh();
    server.failing = [];
    expect(await tryAgain()).toEqual(["GetLedgerErrors"]);
    expect(within(files()).getByRole("alert")).toHaveTextContent(GONE);
    await toastLeaves();
  });

  it("offers Try Again when it could not be read", async () => {
    server.failing = [YEAR];
    await open(FILE);
    expect(within(files()).getByRole("alert")).toHaveTextContent(
      "Failed to load directory contents",
    );

    server.failing = [];
    fireEvent.click(within(files()).getByRole("button", { name: "Try Again" }));
    await settle();
    expect(tree()).toEqual(["2026", "card.bean", "main.bean"]);
  });

  it("replaces its old files while its parent cannot be read, then its row leaves", async () => {
    await open(FILE);
    server.gone = [YEAR];
    server.failing = [ROOT];
    await refresh();
    expect(tree()).toEqual(["2026", "main.bean"]);
    expect(within(files()).getByRole("alert")).toHaveTextContent(GONE);

    server.folders[""] = [entry("main.bean")];
    server.failing = [];
    expect(await tryAgain()).toEqual([ROOT]);
    expect(tree()).toEqual(["main.bean"]);
    await toastLeaves();
  });

  it("is read again when its parent's new listing still has it", async () => {
    await open(FILE);
    server.gone = [YEAR];
    server.failing = [ROOT];
    await refresh();

    server.gone = [];
    server.failing = [];
    expect(await tryAgain()).toEqual([ROOT, YEAR]);
    expect(tree()).toEqual(["2026", "card.bean", "main.bean"]);
    await toastLeaves();
  });
});

describe("sidebar counts that never loaded", () => {
  it.each([
    ["fails", new TypeError("Failed to fetch")],
    ["needs a sign-in", refusal("UNAUTHENTICATED")],
    ["is refused", refusal("FORBIDDEN")],
  ])("raise no toast on any page when their read %s", async (_, failure) => {
    server.failure = failure;
    server.failing = COUNTS;
    const router = await open("journal");
    for (const to of [`${LEDGER}/accounts`, `${LEDGER}/journal`]) {
      await act(() => router.navigate({ to }));
      await settle();
      expect(toasts()).toHaveLength(0);
    }
    await refresh();
    expect(server.reads.filter((read) => COUNTS.includes(read))).toHaveLength(
      4,
    );
    expect(toasts()).toHaveLength(0);
  });
});

/**
 * w31-routine/699. The toast closed after 4 seconds, and nothing on these pages
 * says after that that what they show is old. The layout and its sidebar are
 * still there on the next page, so what they could not read must not hold the
 * toast there.
 */
describe("the toast of a Refresh that failed", () => {
  const EVERYTHING = ["GetLedger", "GetLedgerFile", ...COUNTS, ...LISTINGS];
  /** Longer than a toast stays by itself. */
  const lookAway = () => act(() => vi.advanceTimersByTimeAsync(5000));
  beforeEach(
    () =>
      void vi.useFakeTimers({
        shouldAdvanceTime: true,
        toFake: ["setTimeout", "clearTimeout"],
      }),
  );
  afterEach(() => void vi.useRealTimers());

  it.each([FILE, FOLDER, "errors", "events"])(
    "stays on %s, and does not follow the reader to a page that is fine",
    async (path) => {
      const router = await open(path);
      server.failing = EVERYTHING;
      await refresh();
      await lookAway();
      expect(toasts()).toHaveLength(1);

      server.failing = [];
      await act(() => router.navigate({ to: `${LEDGER}/accounts` }));
      await toastLeaves();
    },
  );

  it("stays on the next file while the tree beside it is old", async () => {
    const router = await open(FILE);
    server.failing = LISTINGS;
    await refresh();
    await act(() =>
      router.navigate({ to: `${LEDGER}/files/blob/main/main.bean` }),
    );
    await lookAway();
    server.failing = [];
    expect(await tryAgain()).toEqual(LISTINGS);
    await toastLeaves();
  });

  it("closes by itself when only the layout and the sidebar are old", async () => {
    await open("journal");
    server.failing = ["GetLedger", ...COUNTS];
    await refresh();
    expect(toasts()).toHaveLength(1);
    await lookAway();
    expect(toasts()).toHaveLength(0);
  });
});
