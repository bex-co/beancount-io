/**
 * The ledger, or a part of it, cannot be read, and the page that is open is
 * chosen again. Its loaders then put an error page, "not found" or the sign-in
 * page in its place, and what was typed was gone without a question
 * (w31-routine/728). One rule keeps every page that holds typed text, so each
 * of them is tried here. The real routes, pages, Refresh, session link and
 * Apollo cache run; only the network answers and the code editor are
 * stand-ins.
 */
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { createSessionLink } from "@/common/apollo/links/session-link";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";
import { base64Encode } from "@/common/lib/utils/encode";
import { discardFileDrafts } from "@/features/ledger-editor/shared/hooks/use-file-drafts";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { routeTree } from "@/routeTree.gen";
import { createLedgerServer, type LedgerServer } from "@/test/ledger-server";
import { stubLocalStorage } from "@/test/stub-local-storage";
import { matchesViewport } from "@/test/viewport-media";
import { responseStatus } from "@/test/response-status";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@/common/root-route/shell-component", () => ({
  ShellComponent: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@tanstack/react-devtools", () => ({ TanStackDevtools: () => null }));
vi.mock("@tanstack/react-router-devtools", () => ({
  TanStackRouterDevtoolsPanel: () => null,
}));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
  reloadPage: vi.fn(),
}));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => null,
}));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false, error: null }),
}));
vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: (props: {
    value?: string;
    onChange?: (value: string) => void;
  }) => (
    <textarea
      aria-label="Source"
      value={props.value ?? ""}
      onChange={(event) => props.onChange?.(event.target.value)}
    />
  ),
}));

const LEDGER = "/ledger/alice/books";
const TYPED = "half typed";
const OUTAGE = "Network Connection Failed";

let server: LedgerServer;
let client: ApolloClient;
let router: ReturnType<typeof buildRouter>;

const file = (path: string, type = "file") => ({
  name: path,
  path,
  type,
  sha: "1",
  size: 9,
  content: base64Encode("saved\n"),
});
const posting = (account: string, number: string) => ({
  account,
  units: { number, currency: "USD" },
});
const entry = {
  entry_hash: "h1",
  directive_type: "Transaction",
  date: "2026-08-01",
  flag: "*",
  payee: "Corner Cafe",
  narration: "Coffee",
  tags: [],
  links: [],
  meta: { filename: "main.bean", lineno: 3 },
  postings: [posting("Expenses:Coffee", "9"), posting("Assets:Cash", "-9")],
};
const points = ["2026-07-31", "2026-08-31"].map((date) => ({
  date,
  balance: { USD: "9" },
}));
const ANSWERS: LedgerServer["answers"] = {
  GetLedgerFile: { getLedgerFile: file("notes.txt") },
  GetLedgerDirContent: { getLedgerDirContent: [file("notes.txt")] },
  GetLedgerEntryContext: {
    getLedgerEntryContext: { slice: "saved\n", sha256sum: "s", entry },
  },
  GetLedgerOperatingCurrencies: {
    getLedger: { id: "alice/books", options: { operatingCurrency: ["USD"] } },
  },
  GetLedgerAccounts: { getLedgerAccounts: ["Assets:Cash", "Assets:Café"] },
  GetLedgerAccountReport: {
    getLedgerAccountReport: {
      linechartData: points,
      intervalTotalsData: points,
      accountBalanceData: points,
    },
  },
  GetLedgerAccountJournal: {
    getLedgerAccountJournal: {
      with_children: false,
      account: "Assets:Cash",
      total: 1,
      items: [{ entry, change: { USD: "-9" }, balance: { USD: "9" } }],
    },
  },
  ListLedgers: { listLedgers: [] },
  ListLedgerCollaborators: { listLedgerCollaborators: [] },
  GetUserByExactMatch: { getUserByExactMatch: [{ username: "bob" }] },
  GenerateTempAssetUploadUrl: {
    generateTempAssetUploadUrl: {
      uploadUrl: "https://storage.test/receipt",
      objectKey: "temp/receipt-1.png",
      expiresIn: 60,
    },
  },
  ParseReceipt: {
    parseReceipt: {
      date: "2026-08-01",
      payee: "Corner Cafe",
      amount: -9,
      currency: "USD",
      sourceAccount: "Assets:Cash",
      targetAccount: "Expenses:Coffee",
    },
  },
  GetPlaidItems: {
    getPlaidItems: [
      {
        id: "bank",
        institutionName: "Home Bank",
        status: "active",
        createdAt: "2026-10-15T00:00:00Z",
      },
    ],
  },
  GetPlaidAccounts: {
    getPlaidAccounts: [
      {
        id: "checking",
        accountName: "Checking",
        accountType: "depository",
        ledgerAccount: "Assets:Cash",
        currency: "USD",
        enabled: true,
      },
    ],
  },
  GetPlaidAccountsForLedger: { getPlaidAccountsForLedger: [] },
  GetUnsyncedPlaidTransactions: {
    getUnsyncedPlaidTransactions: [
      {
        id: "row",
        plaidAccountId: "checking",
        transactionId: "row",
        date: "2026-12-04",
        amount: "4.50",
        name: "Cafe",
        isPending: false,
        accountName: "Checking",
        institutionName: "Home Bank",
        ledgerAccount: "Assets:Cash",
      },
    ],
  },
};

/** The Journal's entry. Budget has none, and asks with this query too. */
const journal = new ApolloLink((operation, forward) => {
  if (
    server.down ||
    !server.session ||
    operation.operationName !== "GetLedgerJournal" ||
    router.state.location.pathname.endsWith("/budget")
  ) {
    return forward(operation);
  }
  const answer = { total: 1, is_empty: false, data: [entry] };
  return new Observable((observer) => {
    observer.next({ data: { getLedgerJournal: answer } });
    observer.complete();
  });
});

function buildRouter(url: string) {
  const localization = createLocalization();
  return createRouter({
    routeTree,
    context: { client, localization },
    isServer: false,
    history: createMemoryHistory({ initialEntries: [url] }),
    Wrap: ({ children }) => (
      <LocalizationProvider localization={localization}>
        <ApolloProvider client={client}>{children}</ApolloProvider>
      </LocalizationProvider>
    ),
  });
}

const wait = (ms = 500) => act(() => vi.advanceTimersByTimeAsync(ms));
/** A page or dialog that is opened for the first time loads its code too. */
async function until(check: () => void) {
  await wait();
  await act(() => vi.waitFor(check, 5000));
  await wait();
}
const settle = () => until(() => expect(router.state.isLoading).toBe(false));

// `hidden`, since a dialog covers the page and its sidebar.
const find = (role: string, name: string | RegExp) =>
  screen.queryAllByRole(role, { name, hidden: true })[0];
const press = async (element: HTMLElement) => {
  fireEvent.click(element);
  await settle();
};
const type = async (element: Element, value = TYPED) => {
  fireEvent.change(element, { target: { value } });
  await settle();
};
const choose = async (name: string, content: string) => {
  const files = [new File([content], name)];
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files },
  });
  await wait(1000);
};
const dialog = () => within(screen.getByRole("dialog"));

async function openPage(path: string) {
  const url = LEDGER + path;
  window.history.replaceState(null, "", url);
  router = buildRouter(url);
  await router.load();
  render(<RouterProvider router={router} />);
  await settle();
  await settle();
}
/** Someone changed the ledger. The header's Refresh then reads it all again. */
async function refresh(change: () => void) {
  server.head += "+";
  await wait(31_000);
  change();
  await press(find("button", /^Out of date/));
}
/**
 * Presses the page's own link, which most have in the sidebar. The others are
 * loaded again at their address, as the app does itself after an outage.
 */
async function chooseAgain() {
  for (const group of ["Import", "Advanced"]) {
    const toggle = find("button", group);
    if (toggle?.getAttribute("aria-expanded") === "false") await press(toggle);
  }
  const { href } = router.state.location;
  const own = [...document.querySelectorAll("a")].find(
    (link) => link.getAttribute("href")?.replace(/\/$/, "") === href,
  );
  if (own) await press(own);
  else {
    act(() => void router.navigate({ href, ignoreBlocker: true }));
    await settle();
  }
}
const notice = () => screen.queryByText(/signed out.*save what you typed/i);
/** The page's one message about reads that failed. */
const message = () =>
  screen.queryByText(/^Connection problem/, { selector: "[data-title]" });

/** Opens another page as a link does, which asks about a draft first. */
async function visit(href: string) {
  act(() => void router.navigate({ href }));
  await settle();
}
const question = () =>
  screen.queryByRole("dialog", { name: /^(Discard|Unsaved)/ });
/** A field that still holds what was typed there. */
const typed = () => screen.queryAllByDisplayValue(TYPED)[0];

const editEntry = async () => {
  await until(() => expect(screen.getByText(/Corner Cafe/)).toBeVisible());
  await press(find("button", /Corner Cafe/));
  await until(() => dialog());
  await type(find("textbox", "Source"));
};
/** Every page of a ledger that holds typed text, and how it is typed. */
const PAGES: [
  name: string,
  path: string,
  begin: () => Promise<void>,
  kept?: () => unknown,
][] = [
  ["Ledger Settings", "/settings", () => type(find("textbox", "Description"))],
  [
    "Invite Collaborator",
    "/settings",
    async () => {
      await press(find("button", "Invite Collaborator"));
      await type(dialog().getAllByRole("combobox")[0], "bob");
      await wait(1000);
      await press(find("option", /bob/));
    },
    () => screen.queryByText("bob"),
  ],
  [
    "a file",
    "/files/blob/main/notes.txt",
    () => type(find("textbox", "Source")),
  ],
  [
    "Create File",
    "/files/new/main",
    async () => {
      const name = document.querySelector("input[data-new-file-name]")!;
      await type(name, "new.txt");
      fireEvent.keyDown(name, { key: "Enter" });
      await settle();
      await type(find("textbox", "Source"));
    },
  ],
  [
    "Upload Files",
    "/files/upload/main",
    () => choose("chosen.bean", "x"),
    () => screen.queryByText("chosen.bean"),
  ],
  [
    "Upload Receipt",
    "/receipt",
    async () => {
      await choose("receipt.png", "png");
      await type(find("textbox", "Payee"));
    },
  ],
  [
    "Smart Import",
    "/import",
    async () => {
      const rows = "2026-09-01,Cafe,Coffee,-4.50\n2026-09-02,Market,Food,-9.00";
      await choose("bank.csv", `Date,Payee,Description,Amount\n${rows}\n`);
      await press(find("button", "Delete row 1"));
    },
    () => screen.queryByText("Market"),
  ],
  ["Query", "/query", () => type(find("textbox", "Source"))],
  ["Ask AI", "/agent", () => type(document.querySelector("main textarea")!)],
  [
    "Overview",
    "",
    () => type(screen.getByPlaceholderText(/^Ask/, { selector: "input" })),
  ],
  ["an entry", "/entry/h1", () => type(find("textbox", "Source"))],
  ["an entry in the Journal", "/journal", editEntry],
  ["an entry of an account", "/account/Assets%3ACaf%C3%A9", editEntry],
  [
    "New Entry",
    "/journal?action=new-entry&directive=note",
    () => type(dialog().getByPlaceholderText("Note content")),
  ],
  [
    "Open Account",
    "/accounts?action=open-account",
    () => type(dialog().getAllByRole("textbox")[0]),
  ],
  [
    "Add Budget",
    "/budget",
    async () => {
      await press(find("button", /Add.*budget/i));
      await type(screen.getByPlaceholderText("500"), "77");
    },
    () => screen.queryByDisplayValue("77"),
  ],
  [
    "Connected Accounts",
    "/link",
    () => type([...document.querySelectorAll("tbody input")].at(-1)!),
  ],
  [
    "Manage Banks",
    "/plaid-connections",
    async () => {
      await press(find("button", "Edit"));
      await type(screen.getByDisplayValue("Assets:Cash"));
    },
  ],
  [
    "Create Ledger",
    "/errors",
    async () => {
      await press(find("combobox", /switch ledger/));
      await press(screen.getByText("Create Ledger"));
      await type(dialog().getAllByRole("textbox")[0]);
    },
  ],
];

/** This lets its text go without a question, with a connection too. */
const ASK_NOTHING = ["Overview"];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const scripted = createLedgerServer();
  server = scripted.server;
  server.public = false;
  server.answers = ANSWERS;
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([
      authErrorLink,
      createSessionLink(vi.fn()),
      journal,
      scripted.link,
    ]),
  });
  vi.mocked(hardNavigate).mockClear();
  stubLocalStorage({});
  vi.stubGlobal("fetch", async () => new Response(null));
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matchesViewport(query) || query.includes("pointer: fine"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(async () => {
  act(() => void toast.dismiss());
  await wait(1000);
  cleanup();
  discardFileDrafts("alice/books");
  client.stop();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each(PAGES)("%s", (name, path, begin, kept = typed) => {
  it("stays in an outage, and says so, when it is chosen again", async () => {
    await openPage(path);
    await begin();
    await refresh(() => (server.down = true));
    // On some pages the message of the Refresh itself has closed by then.
    await wait(12_000);
    await chooseAgain();
    expect(kept()).toBeTruthy();
    expect(message()).toBeVisible();
    expect(screen.queryByText(OUTAGE)).toBeNull();
    if (ASK_NOTHING.includes(name)) return;
    await visit(`${LEDGER}/documents`);
    expect(question()).toBeVisible();
    expect(kept()).toBeTruthy();
  });

  it("stays once the session has ended, until its user is back", async () => {
    await openPage(path);
    await begin();
    await refresh(() => (server.session = null));
    await chooseAgain();
    expect(kept()).toBeTruthy();
    expect(notice()).toBeVisible();
    server.session = "alice";
    fireEvent.focus(window);
    await settle();
    expect(kept()).toBeTruthy();
    expect(notice()).toBeNull();
    expect(hardNavigate).not.toHaveBeenCalled();
  });
});

const query = () => find("textbox", "Source");
async function discard() {
  await press(
    within(question()!).getByRole("button", { name: /^(Discard|Leave)/ }),
  );
}

describe("another page", () => {
  it("is asked about first in an outage, and then shows what it can", async () => {
    await openPage("/query");
    await type(query());
    await refresh(() => (server.down = true));
    await press(find("link", "Journal"));
    expect(question()).toBeVisible();
    expect(typed()).toBe(query());
    await discard();
    expect(router.state.location.pathname).toBe(`${LEDGER}/journal`);
    expect(find("heading", "Journal")).toBeVisible();
    expect(screen.queryByText(OUTAGE)).toBeNull();
  });

  it("does not take the draft along to another ledger", async () => {
    await openPage("/query");
    await type(query());
    await refresh(() => (server.down = true));
    await visit("/ledger/alice/other/query");
    await discard();
    expect(screen.getByText(OUTAGE)).toBeVisible();
    expect(query()).toBeUndefined();
  });

  it("says that an entry is not there, as without a draft", async () => {
    await openPage("/query");
    await type(query());
    server.answers = {
      ...ANSWERS,
      GetLedgerEntryContext: { getLedgerEntryContext: null },
    };
    await visit(`${LEDGER}/entry/gone`);
    await discard();
    expect(find("heading", /^Entry not found/i)).toBeVisible();
  });

  it.each(["/files/tree/main", "/entry/h2", "/account/Assets:Cash"])(
    "goes to the sign-in page once the session has ended: %s",
    async (path) => {
      await openPage("/query");
      await type(query());
      await refresh(() => (server.session = null));
      await visit(LEDGER + path);
      expect(typed()).toBe(query());
      await discard();
      expect(router.state.location.pathname).toBe("/auth/login");
      expect(router.state.location.search).toEqual({ next: LEDGER + path });
    },
  );
});

describe("without typed text", () => {
  it("the page makes way for the error in an outage", async () => {
    await openPage("/query");
    await refresh(() => (server.down = true));
    await chooseAgain();
    expect(screen.getByText(OUTAGE)).toBeVisible();
    expect(query()).toBeUndefined();
  });

  it("the page makes way for the sign-in page once the session has ended", async () => {
    await openPage("/query");
    await refresh(() => (server.session = null));
    expect(hardNavigate).toHaveBeenCalledWith(
      "/auth/login?next=%2Fledger%2Falice%2Fbooks%2Fquery",
    );
    await chooseAgain();
    expect(router.state.location.pathname).toBe("/auth/login");
  });

  it("a direct load shows the error, with its status", async () => {
    server.down = true;
    await openPage("/query");
    expect(screen.getByText(OUTAGE)).toBeVisible();
    expect(responseStatus(router)).toBe(500);
  });
});
