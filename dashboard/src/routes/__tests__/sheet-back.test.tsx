/**
 * On a phone, Back with the ledger's sidebar or another sheet open changed the
 * page behind it and left the sheet over the new page (w31-routine/731). The
 * app's own router, pages and sheets run here on the browser's own history;
 * only the network answers are stand-ins.
 */
import { ApolloClient, ApolloLink, InMemoryCache } from "@apollo/client";
import { RouterProvider } from "@tanstack/react-router";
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
import { getRouter } from "@/router";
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

const apollo = vi.hoisted(() => ({ getClient: vi.fn() }));
vi.mock("@/common/apollo/client", () => apollo);

const LEDGER = "/ledger/alice/books";
const DOCUMENTS = `${LEDGER}/documents`;
const ERRORS = `${LEDGER}/errors`;
const EVENTS = `${LEDGER}/events`;
const SETTINGS = `${LEDGER}/settings`;
const ledger = {
  id: "alice/books",
  name: "books",
  fullName: "alice/books",
  private: true,
  updatedAt: "2026-08-01T00:00:00Z",
  permissions: { admin: true, pull: true, push: true },
};
const file = (path: string) => ({
  name: path,
  path,
  type: "file",
  sha: path,
  size: 1,
  encoding: "base64",
  content: "",
});

let server: LedgerServer;
let client: ApolloClient;
let router: ReturnType<typeof getRouter>;

const wait = (ms = 500) => act(() => vi.advanceTimersByTimeAsync(ms));
/** A page or sheet that is opened for the first time loads its code too. */
async function until(check: () => void) {
  await wait();
  await act(() => vi.waitFor(check, 5000));
  await wait();
}
const settle = () => until(() => expect(router.state.isLoading).toBe(false));

/** A document that starts at the browser's current address. */
async function load() {
  router = getRouter();
  await router.load();
  render(<RouterProvider router={router} />);
  await settle();
}
function unload() {
  cleanup();
  router.history.destroy();
}
async function visit(first: string, ...pages: string[]) {
  window.history.replaceState(null, "", first);
  await load();
  for (const href of pages) await go(href);
}
const go = async (href: string) => {
  act(() => void router.navigate({ href }));
  await settle();
};

const REWRITTEN = `${ERRORS}?time=2025-01`;
/** The page puts another address in the place of its own. */
const rewrite = async (href: string) => {
  act(() => void router.navigate({ href, replace: true, ignoreBlocker: true }));
  await settle();
};

const press = async (element: HTMLElement) => {
  fireEvent.click(element);
  await settle();
};
const back = async () => {
  pressBack();
  await settle();
};
const jump = async (steps: number) => {
  act(() => window.history.go(steps));
  await settle();
};
const at = () => window.location.pathname + window.location.search;
/** The address and the page the router shows are the same. */
const expectPage = (href: string) => {
  expect(at()).toBe(href);
  expect(router.state.location.href).toBe(href);
};

const dialog = (name: string) =>
  screen.queryByRole("dialog", { name, hidden: true });
const sidebar = () => dialog("Sidebar");
const openSidebar = async () => {
  await press(screen.getByRole("button", { name: "Toggle Sidebar" }));
  expect(sidebar()).toBeVisible();
};
const questions = () =>
  screen.queryAllByRole("dialog", { name: "Discard what you typed?" });
const answer = (name: "Discard" | "Keep editing") =>
  press(within(questions()[0]).getByRole("button", { name }));

// The app's router resets the scroll of its pane, which jsdom cannot.
Element.prototype.scrollTo = () => {};
const width = window.innerWidth;
beforeEach(() => {
  window.innerWidth = 390;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const fixture = createLedgerServer();
  server = fixture.server;
  server.answers = {
    ListLedgers: { listLedgers: [ledger] },
    GetLedgerAccounts: { getLedgerAccounts: ["Assets:Cash"] },
    GetLedgerDirContent: {
      getLedgerDirContent: [file("a.bean"), file("b.bean")],
    },
    GetLedgerFile: { getLedgerFile: file("a.bean") },
  };
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([fixture.link]),
  });
  apollo.getClient.mockReturnValue(client);
  stubLocalStorage({});
  vi.stubGlobal("fetch", async () => new Response(null));
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matchesViewport(query),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(async () => {
  act(() => void toast.dismiss());
  await wait(1000);
  unload();
  client.stop();
  window.innerWidth = width;
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the ledger's sidebar on a phone", () => {
  it("closes on Back, and the page stays", async () => {
    await visit(DOCUMENTS, ERRORS);
    // Nothing on the page is loaded again, and no draft is asked about.
    const moves = vi.fn();
    router.history.subscribe(moves);
    for (let times = 0; times < 2; times++) {
      await openSidebar();
      await back();
      expect(sidebar()).toBeNull();
      expectPage(ERRORS);
    }
    expect(moves).not.toHaveBeenCalled();
    await back();
    expectPage(DOCUMENTS);
    await jump(1);
    expectPage(ERRORS);
    expect(sidebar()).toBeNull();
  });

  it("needs one Back after one of its links", async () => {
    await visit(DOCUMENTS, ERRORS);
    const entries = window.history.length;
    await openSidebar();
    expect(window.history.length).toBe(entries);
    await press(within(sidebar()!).getByRole("link", { name: "Budget" }));
    expectPage(`${LEDGER}/budget`);
    expect(sidebar()).toBeNull();
    expect(window.history.length).toBe(entries + 1);
    await back();
    expectPage(ERRORS);
    expect(sidebar()).toBeNull();
  });

  it("closes when Forward or a longer jump changes the page", async () => {
    await visit(DOCUMENTS, ERRORS, EVENTS);
    await openSidebar();
    await jump(-2);
    expectPage(DOCUMENTS);
    expect(sidebar()).toBeNull();

    await openSidebar();
    await jump(1);
    expectPage(ERRORS);
    expect(sidebar()).toBeNull();
  });

  it("leaves nothing behind after a reload", async () => {
    await visit(DOCUMENTS, ERRORS);
    await openSidebar();
    expect(reloadIsWarned()).toBe(false);
    unload();
    await load();
    expectPage(ERRORS);
    expect(sidebar()).toBeNull();
    await back();
    expectPage(DOCUMENTS);
  });

  it("stays when the page only rewrites its own address", async () => {
    await visit(DOCUMENTS, ERRORS);
    await openSidebar();
    await rewrite(REWRITTEN);
    expect(sidebar()).toBeVisible();
    await back();
    expect(sidebar()).toBeNull();
    expectPage(REWRITTEN);
  });

  it("closes on Back with its list of ledgers open", async () => {
    await visit(DOCUMENTS, ERRORS);
    await openSidebar();
    await press(screen.getByRole("combobox", { name: /switch ledger/ }));
    expect(screen.getByText("Create Ledger")).toBeVisible();
    await back();
    expect(sidebar()).toBeNull();
    expect(screen.queryByText("Create Ledger")).toBeNull();
    expectPage(ERRORS);
  });
});

describe("typed text and the sidebar of a phone", () => {
  const description = () =>
    screen.getByRole("textbox", { name: "Description", hidden: true });
  const typeOnPage = async () => {
    await visit(DOCUMENTS, SETTINGS);
    fireEvent.change(description(), { target: { value: "half typed" } });
    await settle();
    await openSidebar();
  };

  it("asks once, when Back leaves the page and not when it closes the sidebar", async () => {
    await typeOnPage();
    await back();
    expect(questions()).toHaveLength(0);
    expect(sidebar()).toBeNull();
    expectPage(SETTINGS);
    expect(description()).toHaveValue("half typed");

    await back();
    expect(questions()).toHaveLength(1);
    await answer("Keep editing");
    expectPage(SETTINGS);
    await back();
    await answer("Discard");
    expect(questions()).toHaveLength(0);
    expectPage(DOCUMENTS);
  });

  it("asks once on a link in the sidebar", async () => {
    await typeOnPage();
    await press(within(sidebar()!).getByRole("link", { name: "Budget" }));
    expect(sidebar()).toBeNull();
    expect(questions()).toHaveLength(1);
    await answer("Discard");
    expect(questions()).toHaveLength(0);
    expectPage(`${LEDGER}/budget`);
  });

  const TITLE = "Create New Ledger";
  const name = () =>
    screen.getByRole("textbox", { name: "Ledger Name", hidden: true });
  const createLedger = async () => {
    await visit(DOCUMENTS, ERRORS);
    await openSidebar();
    await press(screen.getByRole("combobox", { name: /switch ledger/ }));
    await press(screen.getByText("Create Ledger"));
    await until(() => expect(dialog(TITLE)).toBeVisible());
  };

  it("lets a dialog over the sidebar ask", async () => {
    await createLedger();
    fireEvent.change(name(), { target: { value: "travel" } });
    await rewrite(REWRITTEN);
    await back();
    expect(questions()).toHaveLength(1);
    await answer("Keep editing");
    expectPage(REWRITTEN);
    expect(name()).toHaveValue("travel");

    await back();
    await answer("Discard");
    expect(questions()).toHaveLength(0);
    expectPage(DOCUMENTS);
    expect(dialog(TITLE)).toBeNull();
    expect(sidebar()).toBeNull();
  });

  it("closes with an untouched dialog over it", async () => {
    await createLedger();
    await back();
    expect(questions()).toHaveLength(0);
    expect(dialog(TITLE)).toBeNull();
    expect(sidebar()).toBeNull();
    expectPage(DOCUMENTS);
  });
});

describe("a question over the sidebar of a phone", () => {
  /** The list of ledgers, whose sidebar stays open under Edit and Delete. */
  const choose = async (action: "Edit Ledger" | "Delete Ledger") => {
    const news = { getFeed: { items: [], total: 0, hasMore: false } };
    Object.assign(server.answers, { GetFeed: news, GetChangelog: news });
    await visit(DOCUMENTS, "/ledger");
    await openSidebar();
    const menu = screen.getByRole("button", { name: "Settings for books" });
    fireEvent.pointerDown(menu, { button: 0 });
    await settle();
    await press(screen.getByRole("menuitem", { name: action }));
  };
  const question = () => screen.queryByRole("alertdialog");

  it("closes before the sidebar, and no ledger is deleted", async () => {
    await choose("Delete Ledger");
    expect(question()).toHaveAccessibleName("Delete Ledger");
    await back();
    expect(question()).toBeNull();
    expect(sidebar()).toBeVisible();
    expectPage("/ledger");

    await back();
    expect(sidebar()).toBeNull();
    expectPage("/ledger");
    await back();
    expectPage(DOCUMENTS);
    expect(server.requests).not.toContain("DeleteLedger");
  });

  it("closes before the form that asks it, and the ledger stays private", async () => {
    await choose("Edit Ledger");
    const form = () => dialog("Edit Ledger Settings");
    fireEvent.click(within(form()!).getByRole("switch"));
    await press(within(form()!).getByRole("button", { name: "Save" }));
    expect(question()).toHaveAccessibleName("Make this ledger public?");
    await back();
    expect(question()).toBeNull();
    expect(questions()).toHaveLength(0);
    expect(form()).toBeVisible();
    // Under the form, whose dialog takes the sidebar's name from it.
    expect(screen.getByText("Sidebar")).toBeInTheDocument();

    await back();
    expect(questions()).toHaveLength(1);
    await answer("Discard");
    expectPage(DOCUMENTS);
    expect(server.requests).not.toContain("UpdateLedger");
  });
});

describe("the other sheets of a phone", () => {
  it("closes Filters on Back and keeps what was chosen there", async () => {
    await visit(DOCUMENTS, `${LEDGER}/journal`);
    await press(screen.getByRole("button", { name: "Filters" }));
    const chosen = `${LEDGER}/journal?time=2025-01`;
    await go(chosen);
    expect(dialog("Filters")).toBeVisible();
    await back();
    expect(dialog("Filters")).toBeNull();
    expectPage(chosen);
  });

  const blob = (name: string) => `${LEDGER}/files/blob/main/${name}`;
  it("closes the file tree on Back and keeps the file", async () => {
    await visit(blob("a.bean"), blob("b.bean"));
    await press(screen.getByRole("button", { name: "Files" }));
    expect(dialog("Files")).toBeVisible();
    await back();
    expect(dialog("Files")).toBeNull();
    expectPage(blob("b.bean"));
  });

  it("leaves a new file on Back while the page asks for its name", async () => {
    await visit(blob("a.bean"), `${LEDGER}/files/new/main/`);
    await until(() => expect(dialog("Create File")).toBeVisible());
    await back();
    expectPage(blob("a.bean"));
    expect(dialog("Create File")).toBeNull();
  });
});
