/**
 * A public ledger refuses nothing once the session has ended: it answers a
 * Refresh as for a stranger, without permissions. The page took that answer, so
 * a receipt review and a Smart Import were gone, a file's draft lost its Save,
 * and signing in again brought nothing back (w31-routine/718). The real routes,
 * pages, Refresh, session link and Apollo cache run here; only the network
 * answers and the code editor are stand-ins. Nothing is uploaded and no model
 * is asked.
 */
import { ApolloClient, ApolloLink, InMemoryCache } from "@apollo/client";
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
import {
  checkSession,
  createSessionLink,
} from "@/common/apollo/links/session-link";
import { noteSessionElsewhere } from "@/common/apollo/signed-in-user";
import { base64Encode } from "@/common/lib/utils/encode";
import {
  hardNavigate,
  reloadPage,
} from "@/common/lib/navigation/hard-navigate";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { routeTree } from "@/routeTree.gen";
import { createLedgerServer, type LedgerServer } from "@/test/ledger-server";
import { stubLocalStorage } from "@/test/stub-local-storage";
import { matchesViewport } from "@/test/viewport-media";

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
vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: (props: {
    value?: string;
    options?: { readOnly?: boolean };
    onChange?: (value: string) => void;
  }) => (
    <textarea
      aria-label="Source"
      readOnly={Boolean(props.options?.readOnly)}
      value={props.value ?? ""}
      onChange={(event) => props.onChange?.(event.target.value)}
    />
  ),
}));

let server: LedgerServer;
let client: ApolloClient;
let router: ReturnType<typeof buildRouter>;

const settle = (ms = 500) => act(() => vi.advanceTimersByTimeAsync(ms));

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

async function openPage(url: string) {
  window.history.replaceState(null, "", url);
  router = buildRouter(url);
  await router.load();
  render(<RouterProvider router={router} />);
  await settle(1000);
}

/** Any other page of the ledger, whatever it takes with it. */
const go = async (page: string) => {
  const to = `/ledger/alice/books/${page}`;
  await act(() => router.navigate({ to, ignoreBlocker: true }));
  await settle();
};
const button = (name: string | RegExp) =>
  screen.queryByRole("button", { name });
const field = (name: string) => screen.getByRole("textbox", { name });
const press = async (element: HTMLElement | null) => {
  fireEvent.click(element!);
  await settle();
};
const type = async (name: string, value: string) => {
  fireEvent.change(field(name), { target: { value } });
  await settle();
};
const choose = async (file: File) => {
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [file] },
  });
  await settle(1000);
};
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const scripted = createLedgerServer();
  server = scripted.server;
  server.answers = {
    GetLedgerFile: {
      getLedgerFile: {
        name: "notes.txt",
        path: "notes.txt",
        type: "file",
        sha: "s1",
        size: 9,
        content: base64Encode("original\n"),
      },
    },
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
        description: "Coffee",
        amount: -12.5,
        currency: "USD",
        sourceAccount: "Assets:Checking",
        targetAccount: "Expenses:Coffee",
      },
    },
  };
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([
      authErrorLink,
      createSessionLink(vi.fn()),
      scripted.link,
    ]),
  });
  vi.mocked(hardNavigate).mockClear();
  vi.mocked(reloadPage).mockClear();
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
  await settle(1000);
  cleanup();
  client.stop();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Someone changed the ledger. The header's Refresh then reads it all again. */
async function refresh(change: Partial<LedgerServer> = {}) {
  server.head += "+";
  await settle(31_000);
  Object.assign(server, change);
  await press(button(/^Out of date/));
}
/** Back from the tab with the sign-in page. */
async function comeBack(session: LedgerServer["session"]) {
  server.session = session;
  server.requests = [];
  fireEvent.focus(window);
  await settle();
}
const notice = () => screen.queryByText(/signed out.*save what you typed/i);
/** The sidebar's, which each page of the ledger has for whoever may write. */
const newEntry = () =>
  screen.queryByRole("link", { name: "Add new journal entry" });

const FILE = "/ledger/alice/books/files/blob/main/notes.txt";
const readReceipt = async () => {
  await openPage("/ledger/alice/books/receipt");
  await choose(new File(["png"], "receipt.png", { type: "image/png" }));
};
/** Each opens a page and begins something there, and says what must stay. */
const WORK: [string, () => Promise<void>, () => void][] = [
  [
    "a file's draft",
    async () => {
      await openPage(FILE);
      await type("Source", "half typed");
    },
    () => {
      expect(field("Source")).toHaveValue("half typed");
      expect(field("Source")).not.toHaveAttribute("readonly");
      expect(button("Save")).toBeEnabled();
    },
  ],
  [
    "a corrected receipt",
    async () => {
      await readReceipt();
      await type("Payee", "Corrected Cafe");
    },
    () => {
      expect(field("Payee")).toHaveValue("Corrected Cafe");
      expect(button("Record Transaction")).toBeEnabled();
    },
  ],
  [
    // Reading it again would spend the AI allowance again.
    "a receipt that was read",
    readReceipt,
    () => {
      expect(field("Payee")).toHaveValue("Corner Cafe");
      expect(button("Record Transaction")).toBeEnabled();
    },
  ],
  [
    "a changed setting",
    async () => {
      await openPage("/ledger/alice/books/settings");
      await type("Description", "Household");
    },
    () => {
      expect(field("Description")).toHaveValue("Household");
      expect(field("Description")).toBeEnabled();
      expect(button("Save")).toBeEnabled();
    },
  ],
  [
    "a Smart Import",
    async () => {
      await openPage("/ledger/alice/books/import");
      const rows = "2026-09-01,Cafe,Coffee,-4.50\n2026-09-02,Market,Food,-9.00";
      await choose(
        new File([`Date,Payee,Description,Amount\n${rows}\n`], "bank.csv"),
      );
      await press(button("Delete row 1"));
    },
    () => {
      expect(screen.getByText("Market")).toBeVisible();
      expect(screen.queryByText("Cafe")).toBeNull();
      expect(button("Continue to Configure")).toBeEnabled();
    },
  ],
];

describe.each(WORK)(
  "%s, when the session has ended",
  (_, begin, expectKept) => {
    it("stays through a Refresh, and until its user has signed in again", async () => {
      await begin();
      await refresh({ session: null });
      expectKept();
      expect(notice()).toBeVisible();
      expect(newEntry()).toBeVisible();

      await comeBack("alice");
      expectKept();
      expect(notice()).toBeNull();
      expect(newEntry()).toBeVisible();
      expect(server.requests.toSorted()).toEqual([
        "GetCurrentUser",
        "GetLedger",
        "ListLedgers",
      ]);
      expect(hardNavigate).not.toHaveBeenCalled();
      expect(reloadPage).not.toHaveBeenCalled();
    });

    it("goes when somebody else signs in", async () => {
      await begin();
      await refresh({ session: null });
      await comeBack("bob");
      expect(reloadPage).toHaveBeenCalledOnce();
      expect(document.body).toHaveTextContent("");
    });
  },
);

// Nothing was typed, so the page went to the sign-in page at once.
it("keeps a receipt that was read on a private ledger too", async () => {
  server.public = false;
  await readReceipt();
  await refresh({ session: null });
  expect(field("Payee")).toHaveValue("Corner Cafe");
  expect(notice()).toBeVisible();
  expect(hardNavigate).not.toHaveBeenCalled();
});

describe("the write controls of a public ledger", () => {
  it("are the server's again once the user is back, also without rights", async () => {
    await readReceipt();
    await refresh({ session: null });
    expect(newEntry()).toBeVisible();
    // Meanwhile the owner's rights were taken away.
    server.writable = false;
    await comeBack("alice");
    expect(newEntry()).toBeNull();
    expect(button("Record Transaction")).toBeNull();
    expect(screen.getByText(/read-only for you/)).toBeVisible();
  });

  it("go with the draft, and do not come with the next one", async () => {
    await openPage("/ledger/alice/books/query");
    await type("Source", "SELECT account");
    await refresh({ session: null });
    expect(newEntry()).toBeVisible();
    await type("Source", "");
    expect(newEntry()).toBeNull();
    await type("Source", "SELECT date");
    expect(newEntry()).toBeNull();
  });

  it("are back in Files after another file was opened", async () => {
    await openPage(FILE);
    await type("Source", "half typed");
    await refresh({ session: null });
    await go("files/blob/main/other.txt");
    await go("files/blob/main/notes.txt");
    await comeBack("alice");
    expect(field("Source")).toHaveValue("half typed");
    expect(button("Save")).toBeEnabled();
  });

  it("are back without a draft when the user signs in in another tab", async () => {
    await openPage("/ledger/alice/books/query");
    await type("Source", "SELECT account");
    await refresh({ session: null });
    await type("Source", "");
    expect(newEntry()).toBeNull();

    // What the browser's client does with the message from that tab.
    server.session = "alice";
    expect(noteSessionElsewhere(client, false)).toBe(true);
    await act(() => checkSession(client));
    await settle();
    expect(newEntry()).toBeVisible();
    expect(hardNavigate).not.toHaveBeenCalled();
  });

  it("are never shown to a reader who was not signed in", async () => {
    server.session = null;
    await openPage("/ledger/alice/books/query");
    await type("Source", "SELECT account");
    await act(() => client.refetchQueries({ include: "active" }));
    await act(() => router.invalidate());
    fireEvent.focus(window);
    await settle();
    expect(field("Source")).toHaveValue("SELECT account");
    expect(newEntry()).toBeNull();
    expect(notice()).toBeNull();
    await go("receipt");
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });
});

describe("New Entry on a public ledger", () => {
  const dialog = () => screen.queryByRole("dialog", { name: /New Entry/ });
  const text = () => within(dialog()!).getByPlaceholderText("Note content");
  const tab = (name: string) => {
    fireEvent.mouseDown(within(dialog()!).getByRole("tab", { name }));
    return settle();
  };
  /** The connection was down when it was opened. */
  async function typeNote() {
    await openPage("/ledger/alice/books/journal");
    await refresh({ down: true });
    await press(screen.getAllByRole("link", { name: "New Entry" })[0]);
    await tab("Note");
    fireEvent.change(text(), { target: { value: "half typed" } });
    await settle();
    Object.assign(server, { down: false, session: null });
  }

  it("stays when Try Again finds that the session has ended", async () => {
    await typeNote();
    const shown = document.querySelector<HTMLElement>("[data-sonner-toast]")!;
    await press(
      within(shown).getByRole("button", { name: "Try Again", hidden: true }),
    );
    expect(text()).toHaveValue("half typed");
    expect(notice()).toBeVisible();
    await comeBack("alice");
    expect(text()).toHaveValue("half typed");
    expect(notice()).toBeNull();
  });

  // Each tab is in the address, and the page asks who is signed in.
  it("stays when one of its tabs finds that the session has ended", async () => {
    await typeNote();
    await tab("Balance");
    await tab("Note");
    expect(text()).toHaveValue("half typed");
    expect(notice()).toBeVisible();
  });

  it("does not keep its user signed in on the next page", async () => {
    await typeNote();
    await go("errors");
    expect(newEntry()).toBeNull();
    expect(screen.getByRole("link", { name: /^Log In/ })).toBeVisible();
  });
});
