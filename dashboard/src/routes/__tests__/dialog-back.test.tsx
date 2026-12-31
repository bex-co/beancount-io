/**
 * Back, or a link that changes the page, closed six dialogs with typed text in
 * them, and Escape in the same dialogs asked first (w31-routine/730). The real
 * routes, pages and dialogs run here on the browser's own history; only the
 * network answers are stand-ins.
 */
import { ApolloClient, ApolloLink, InMemoryCache } from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  createBrowserHistory,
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
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { routeTree } from "@/routeTree.gen";
import { createLedgerServer, type LedgerServer } from "@/test/ledger-server";
import { pressBack, reloadIsWarned } from "@/test/render-after-journal";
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

const LEDGER = "/ledger/alice/books";
const ledger = (name: string) => ({
  id: `alice/${name}`,
  name,
  fullName: `alice/${name}`,
  private: true,
  updatedAt: "2026-08-01T00:00:00Z",
  permissions: { admin: true, pull: true, push: true },
});
const account = {
  account: "Assets:Cash",
  entryHash: "h1",
  closeEntryHash: null,
  openedAt: "2020-01-01",
  closedAt: null,
  currencies: [],
  entryCount: 1,
  referenceCount: 1,
  balance: {},
};
const ANSWERS: LedgerServer["answers"] = {
  ListLedgers: { listLedgers: [ledger("books")] },
  GetLedgerAccountDirectives: { getLedgerAccountDirectives: [account] },
  GetLedgerAccounts: { getLedgerAccounts: ["Assets:Cash"] },
  GetFeed: { getFeed: { items: [], total: 0, hasMore: false } },
  GetChangelog: { getFeed: { items: [], total: 0, hasMore: false } },
  ListPublicKeys: { listPublicKeys: [] },
  ApiKeys: { apiKeys: [] },
  BulkEntries: { bulkEntries: { success: true } },
  CreateLedger: { createLedger: ledger("travel") },
  UpdateLedger: { updateLedger: ledger("books") },
  UpdateUsername: { updateUsername: { id: "alice-id", username: "alicia" } },
  UpdateProfile: { updateProfile: { id: "alice-id", firstName: "Alicia" } },
  CreatePublicKey: { createPublicKey: { id: 1, title: "laptop", key: "k" } },
  CreateApiKey: {
    createApiKey: {
      plaintext: "the-new-token",
      key: { id: "1", name: "laptop", scopes: ["ledger.read"] },
    },
  },
};

let server: LedgerServer;
let client: ApolloClient;
let history: ReturnType<typeof createBrowserHistory>;
let router: ReturnType<typeof buildRouter>;

function buildRouter() {
  const localization = createLocalization();
  return createRouter({
    routeTree,
    context: { client, localization },
    isServer: false,
    history,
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

const press = async (element: HTMLElement) => {
  fireEvent.click(element);
  await settle();
};
const button = (name: string | RegExp) =>
  screen.getAllByRole("button", { name, hidden: true })[0];
/** A menu opens on the pointer, and its item takes the click. */
const choose = async (menu: string | RegExp, item: string | RegExp) => {
  fireEvent.keyDown(button(menu), { key: "Enter" });
  await settle();
  await press(screen.getByRole("menuitem", { name: item }));
};

const question = () =>
  screen.queryByRole("dialog", { name: "Discard what you typed?" });
const answer = (name: "Discard" | "Keep editing") =>
  press(within(question()!).getByRole("button", { name }));
const back = async () => {
  pressBack();
  await settle();
};
const at = () => window.location.pathname + window.location.search;

interface Case {
  /** The page before the one with the dialog. */
  from: string;
  page: string;
  title: string;
  open: () => Promise<void>;
  field: () => HTMLElement;
  typed: string;
  /** What else the form needs before it can be saved. */
  complete?: () => void;
  save: string;
  /** The page once it is saved, when it is another one. */
  saved?: string;
  /** What the dialog shows once it is saved, when it stays open. */
  stays?: string;
}
const textbox = (name: string) => () =>
  within(screen.getAllByRole("dialog", { hidden: true })[0]).getByRole(
    "textbox",
    { name, hidden: true },
  );
const createLedger = {
  title: "Create New Ledger",
  field: textbox("Ledger Name"),
  typed: "travel",
  save: "Create Ledger",
  saved: "/ledger/alice/travel",
};
const SWITCHER: Case = {
  ...createLedger,
  from: `${LEDGER}/documents`,
  page: `${LEDGER}/errors`,
  open: async () => {
    await press(screen.getByRole("combobox", { name: /switch ledger/ }));
    await press(screen.getByText("Create Ledger"));
  },
};
const CASES: [string, Case][] = [
  [
    "Open Account",
    {
      from: `${LEDGER}/documents`,
      page: `${LEDGER}/accounts`,
      title: "Open Account",
      open: () =>
        press(screen.getAllByRole("link", { name: "Open Account" })[0]),
      field: textbox("Account Name"),
      typed: "Assets:Bank",
      save: "Open Account",
    },
  ],
  [
    "Close Account",
    {
      from: `${LEDGER}/documents`,
      page: `${LEDGER}/accounts`,
      title: "Close Account",
      open: () => choose(/^Actions for/, /^Close Account/),
      field: () => screen.getByLabelText("Close Date"),
      typed: "2024-02-03",
      save: "Close Account",
    },
  ],
  [
    "a new access token",
    {
      from: "/settings/danger-zone",
      page: "/settings/api-keys",
      title: "Create personal access token",
      open: () => press(button("New token")),
      field: textbox("Token name"),
      typed: "laptop",
      save: "Create token",
      stays: "the-new-token",
    },
  ],
  [
    "a new SSH key",
    {
      from: "/settings/danger-zone",
      page: "/settings/ssh-keys",
      title: "Create New SSH Key",
      open: () => press(button("New SSH key")),
      field: textbox("Key Title"),
      typed: "laptop",
      complete: () =>
        fireEvent.change(screen.getByLabelText("Public Key"), {
          target: { value: "ssh-ed25519 synthetic" },
        }),
      save: "Create Key",
    },
  ],
  [
    "Change Name",
    {
      from: "/settings/danger-zone",
      page: "/settings/general",
      title: "Change Name",
      open: () =>
        press(screen.getAllByRole("button", { name: "Edit", hidden: true })[0]),
      field: () => screen.getByLabelText("First Name"),
      typed: "Alicia",
      save: "Save",
    },
  ],
  [
    "Change Username",
    {
      from: "/settings/danger-zone",
      page: "/settings/general",
      title: "Change Username",
      open: () =>
        press(screen.getAllByRole("button", { name: "Edit", hidden: true })[1]),
      field: textbox("Username"),
      typed: "alicia",
      save: "Save",
    },
  ],
  ["Create Ledger in the ledger switcher", SWITCHER],
  [
    "Create Ledger in the ledger list",
    {
      ...createLedger,
      from: "/settings/danger-zone",
      page: "/ledger",
      open: () => press(screen.getByTestId("create-ledger-btn")),
    },
  ],
  [
    "Create Ledger on the ledger list of a phone",
    {
      ...createLedger,
      from: "/settings/danger-zone",
      page: "/ledger",
      open: () =>
        press(
          within(
            screen.getByRole("region", { name: "Your Ledgers" }),
          ).getByRole("button", { name: "Create Ledger" }),
        ),
    },
  ],
  [
    "Edit Ledger",
    {
      from: "/settings/danger-zone",
      page: "/ledger",
      title: "Edit Ledger Settings",
      open: () => choose(/^Settings for/, "Edit Ledger"),
      field: textbox("Ledger Name"),
      typed: "travel",
      save: "Save",
    },
  ],
];

const open = (title: string) =>
  screen.queryByRole("dialog", { name: title, hidden: true });

async function openDialog(
  { from, page, title, open: begin }: Case,
  before?: () => Promise<void>,
) {
  window.history.replaceState(null, "", from);
  history = createBrowserHistory();
  router = buildRouter();
  await router.load();
  render(<RouterProvider router={router} />);
  await settle();
  act(() => void router.navigate({ href: page }));
  await settle();
  await before?.();
  await begin();
  await until(() => expect(open(title)).toBeVisible());
}
async function type({ field, typed }: Case) {
  field().focus();
  fireEvent.change(field(), { target: { value: typed } });
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const scripted = createLedgerServer();
  server = scripted.server;
  server.answers = ANSWERS;
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([scripted.link]),
  });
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
  client.stop();
  history.destroy();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each(CASES)("%s", (_name, dialog) => {
  it("asks on Back once something was typed", async () => {
    await openDialog(dialog);
    const page = at();
    await type(dialog);

    await back();
    expect(question()).toBeVisible();
    await answer("Keep editing");
    expect(question()).toBeNull();
    expect(at()).toBe(page);
    expect(dialog.field()).toHaveValue(dialog.typed);
    expect(dialog.field()).toHaveFocus();
    expect(reloadIsWarned()).toBe(true);

    await back();
    await answer("Discard");
    expect(question()).toBeNull();
    expect(open(dialog.title)).toBeNull();
    expect(at()).not.toBe(page);
    expect(reloadIsWarned()).toBe(false);
  });

  it("asks on a link to another page", async () => {
    await openDialog(dialog);
    const page = at();
    await type(dialog);
    act(() => void router.navigate({ href: "/ledger-gallery" }));
    await settle();
    expect(question()).toBeVisible();
    expect(at()).toBe(page);
    await answer("Discard");
    expect(at()).toBe("/ledger-gallery");
    expect(open(dialog.title)).toBeNull();
  });

  it("closes at once on Back when nothing was typed", async () => {
    await openDialog(dialog);
    const page = at();
    await back();
    expect(question()).toBeNull();
    expect(open(dialog.title)).toBeNull();
    expect(at()).not.toBe(page);
  });

  it("waits for a save, and is done without a question", async () => {
    await openDialog(dialog);
    const page = at();
    await type(dialog);
    dialog.complete?.();
    await settle();
    server.delay = 3000;
    fireEvent.click(
      within(open(dialog.title)!).getByRole("button", { name: dialog.save }),
    );
    await wait(1000);
    pressBack();
    await wait(1000);
    expect(question()).toBeNull();
    expect(open(dialog.title)).toBeVisible();
    expect(at()).toBe(page);

    server.delay = 0;
    await wait(3000);
    await settle();
    expect(question()).toBeNull();
    if (dialog.stays) {
      expect(screen.getByDisplayValue(dialog.stays)).toBeVisible();
    } else {
      expect(open(dialog.title)).toBeNull();
      expect(at()).toBe(dialog.saved ?? dialog.page);
    }
    expect(reloadIsWarned()).toBe(false);
    await back();
    expect(question()).toBeNull();
  });
});

it("holds Back but no reload while a dialog with nothing typed is saved", async () => {
  const dialog = CASES.find(([name]) => name === "Close Account")![1];
  await openDialog(dialog);
  server.delay = 3000;
  fireEvent.click(
    within(open(dialog.title)!).getByRole("button", { name: dialog.save }),
  );
  await wait(1000);
  // The way to the sign-in page, once the session has ended, is a new document.
  expect(reloadIsWarned()).toBe(false);
  pressBack();
  await wait(1000);
  expect(question()).toBeNull();
  expect(open(dialog.title)).toBeVisible();
  expect(at()).toBe(dialog.page);
});

/** Create Ledger, half typed, over a changed Description in Ledger Settings. */
async function typeOnBoth() {
  const dialog = { ...SWITCHER, page: `${LEDGER}/settings` };
  await openDialog(dialog, async () => {
    fireEvent.change(description(), { target: { value: "half typed" } });
    await settle();
  });
  await type(dialog);
  return dialog;
}
const description = () =>
  screen.getByRole("textbox", { name: "Description", hidden: true });

describe("a dialog over a page that holds typed text too", () => {
  it("asks once for both", async () => {
    const dialog = await typeOnBoth();
    await back();
    expect(screen.getAllByRole("dialog", { name: /^Discard/ })).toHaveLength(1);
    await answer("Keep editing");
    expect(question()).toBeNull();
    expect(at()).toBe(dialog.page);
    expect(dialog.field()).toHaveValue(dialog.typed);

    await back();
    await answer("Discard");
    expect(question()).toBeNull();
    expect(at()).toBe(dialog.from);
    expect(open(dialog.title)).toBeNull();
  });

  it("leaves the page's text to the page once the dialog is saved", async () => {
    const dialog = await typeOnBoth();
    await press(
      within(open(dialog.title)!).getByRole("button", { name: dialog.save }),
    );
    expect(server.requests).toContain("CreateLedger");
    expect(open(dialog.title)).toBeNull();
    expect(question()).toBeVisible();
    await answer("Keep editing");
    expect(at()).toBe(dialog.page);
    expect(description()).toHaveValue("half typed");
  });
});

describe("a page that stays when only its address changes", () => {
  it("closes the dialog on Discard, and on Back when nothing was typed", async () => {
    const dialog = CASES.find(([name]) => name === "Close Account")![1];
    // Open Account and Cancel leave two entries for the same page.
    await openDialog(dialog, async () => {
      await press(screen.getAllByRole("link", { name: "Open Account" })[0]);
      await press(button("Cancel"));
    });
    await type(dialog);
    await back();
    await answer("Discard");
    expect(at()).toBe(dialog.page);
    expect(open(dialog.title)).toBeNull();

    act(() => window.history.forward());
    await settle();
    await dialog.open();
    expect(open(dialog.title)).toBeVisible();
    await back();
    expect(at()).toBe(dialog.page);
    expect(open(dialog.title)).toBeNull();
  });

  it("keeps the dialog when the page rewrites its own address", async () => {
    await openDialog(SWITCHER);
    const rewrite = async (time: string) => {
      const href = `${SWITCHER.page}?time=${time}`;
      act(
        () =>
          void router.navigate({ href, replace: true, ignoreBlocker: true }),
      );
      await settle();
      expect(at()).toBe(href);
      expect(open(SWITCHER.title)).toBeVisible();
    };
    await rewrite("2025");
    await type(SWITCHER);
    await rewrite("2026");
    expect(SWITCHER.field()).toHaveValue(SWITCHER.typed);
  });
});
