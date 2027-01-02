/**
 * With an unsaved file, a file or folder that is gone, or cannot be read, used
 * to open outside the Files workspace: no tree, no request to sign in again,
 * and no question before the typed text was lost (w31-routine/727). The real
 * routes, pages, session link and Apollo cache run here; only the network
 * answers and the code editor are stand-ins.
 */
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  createBrowserHistory,
  createRouter,
  RouterProvider,
  type RouterHistory,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { GraphQLError } from "graphql";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { createSessionLink } from "@/common/apollo/links/session-link";
import { base64Encode } from "@/common/lib/utils/encode";
import {
  discardFileDrafts,
  unsavedFiles,
} from "@/features/ledger-editor/shared/hooks/use-file-drafts";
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

const LEDGER = "alice/books";
const FILES = `/ledger/${LEDGER}/files`;

let server: LedgerServer;
let client: ApolloClient;
let history: RouterHistory;
let router: ReturnType<typeof buildRouter>;
/** What somebody else took out of the ledger, and what cannot be read. */
let gone: string[];
let unreadable: string[];

const entry = (path: string, type: "file" | "dir" = "file") => ({
  name: path.split("/").at(-1),
  path,
  type,
  sha: `${path}-1`,
  size: 9,
});

/** The tree still lists `docs`, `notes.txt` and `other.txt`. */
const files = new ApolloLink((operation, forward) => {
  const { path = "", dirPath } = operation.variables;
  if (unreadable.includes(path)) {
    return new Observable((observer) =>
      observer.error(new TypeError("Failed to fetch")),
    );
  }
  const refused = !server.public && !server.session;
  if (!refused && gone.includes(dirPath)) {
    return new Observable((observer) => {
      observer.next({
        errors: [
          new GraphQLError("Directory not found", {
            extensions: { code: "NOT_FOUND" },
          }),
        ],
      });
      observer.complete();
    });
  }
  const content = base64Encode(`saved ${path}\n`);
  server.answers = {
    GetLedgerFile: {
      getLedgerFile: gone.includes(path) ? null : { ...entry(path), content },
    },
    GetLedgerDirContent: {
      getLedgerDirContent: dirPath
        ? [entry("docs/inner.txt")]
        : [entry("docs", "dir"), entry("notes.txt"), entry("other.txt")],
    },
    UpdateLedgerFile: {
      updateLedgerFile: { ...entry(path), sha: "2", notLoaded: [] },
    },
  };
  return forward(operation);
});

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
/** A page that is opened for the first time loads its code too. */
async function settle(ms?: number) {
  await wait(ms);
  await act(() =>
    vi.waitFor(() => expect(router.state.isLoading).toBe(false), 5000),
  );
  await wait();
}

const button = (name: string | RegExp) =>
  screen.queryByRole("button", { name });
const link = (name: string | RegExp) => screen.queryByRole("link", { name });
const row = (name: RegExp) => screen.queryByRole("treeitem", { name });
const source = () => screen.queryByRole("textbox", { name: "Source" });
const question = () => screen.queryByRole("dialog", { name: /unsaved/i });
const notice = () => screen.queryByText(/signed out.*save what you typed/i);
const at = () => router.state.location.pathname;

async function press(element: HTMLElement | null) {
  fireEvent.click(element!);
  await settle();
}
async function openPage(path: string) {
  window.history.replaceState(null, "", `${FILES}/${path}`);
  history = createBrowserHistory();
  router = buildRouter();
  await router.load();
  render(<RouterProvider router={router} />);
  await settle(1000);
}
async function editNotes() {
  await openPage("blob/main/notes.txt");
  fireEvent.change(source()!, { target: { value: "half typed" } });
  await settle();
}
/** Someone changed the ledger, and the header's Refresh meets `change`. */
async function refresh(change: () => void) {
  server.head += "+";
  await settle(31_000);
  change();
  await press(button(/^Out of date/));
}
/** Whether the browser asks before the tab is closed or reloaded. */
function asksBeforeReload() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

const openOther = () => press(row(/^other/));
/** As from a link in the page, or Back. */
async function visit(path: string) {
  act(() => router.history.push(`${FILES}/${path}`));
  await settle();
}

const PAGES = [
  {
    name: "a file that is gone",
    away: () => (gone = ["other.txt"]),
    path: "blob/main/other.txt",
    open: openOther,
    says: "File not found: other.txt",
    status: 404,
  },
  {
    name: "a file that cannot be read",
    away: () => (unreadable = ["other.txt"]),
    path: "blob/main/other.txt",
    open: openOther,
    says: "Failed to load file content",
    alone: "Something went wrong",
    status: 500,
  },
  {
    name: "a folder that is gone",
    away: () => (gone = ["docs"]),
    path: "tree/main/docs",
    open: () => visit("tree/main/docs"),
    says: "Folder not found: docs",
    status: 404,
  },
  {
    name: "a branch that is not there",
    away: () => undefined,
    path: "tree/old",
    open: () => visit("tree/old"),
    says: "Branch “old” isn't available here. Files are shown from main.",
    status: 404,
  },
];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  gone = [];
  unreadable = [];
  const scripted = createLedgerServer();
  server = scripted.server;
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([
      authErrorLink,
      createSessionLink(vi.fn()),
      files,
      scripted.link,
    ]),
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
  discardFileDrafts(LEDGER);
  client.stop();
  history.destroy();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each(PAGES)("$name", ({ away, path, open, says, alone, status }) => {
  /** The page says what happened, inside Files, and notes.txt is safe. */
  function expectKept() {
    expect(at()).toBe(`${FILES}/${path}`);
    // The tree says it as well, below a folder that is gone (w31-routine/729).
    const page = { ignore: "[role=tree] *" };
    expect(screen.getByText(says, page)).toBeVisible();
    expect(row(/^notes.*unsaved/i)).toBeVisible();
    // On a phone this opens the tree.
    expect(button("Files")).toBeVisible();
    expect(asksBeforeReload()).toBe(true);
  }

  it("keeps an unsaved file, and asks before Files is left", async () => {
    away();
    await editNotes();
    await open();
    expectKept();
    expect(notice()).toBeNull();
    await press(link("Journal"));
    expect(question()).toHaveTextContent("notes.txt");
    await press(within(question()!).getByRole("button", { name: "Stay" }));
    expectKept();
    await press(row(/^notes/));
    expect(source()).toHaveValue("half typed");
  });

  it.each(["public", "private"])(
    "keeps the request to sign in again on a %s ledger",
    async (ledger) => {
      server.public = ledger === "public";
      away();
      await editNotes();
      await refresh(() => (server.session = null));
      await open();
      expect(at()).toBe(`${FILES}/${path}`);
      expect(notice()).toBeVisible();
      server.session = "alice";
      fireEvent.focus(window);
      await settle();
      expect(notice()).toBeNull();
      expectKept();
      await press(row(/^notes/));
      expect(source()).toHaveValue("half typed");
      await press(button("Save"));
      expect(unsavedFiles(LEDGER)).toEqual([]);
    },
  );

  it("stands alone when nothing is unsaved", async () => {
    away();
    await openPage(path);
    expect(screen.getByText(alone ?? says)).toBeVisible();
    expect(screen.queryByRole("tree")).toBeNull();
    expect(responseStatus(router)).toBe(status);
    expect(asksBeforeReload()).toBe(false);
  });
});

it("reads a file again in place", async () => {
  await editNotes();
  unreadable = ["other.txt"];
  await openOther();
  await press(button("Try Again"));
  expect(screen.getByRole("alert")).toHaveTextContent("Failed to load file");
  unreadable = [];
  await press(button("Try Again"));
  expect(source()).toHaveValue("saved other.txt\n");
  expect(unsavedFiles(LEDGER)).toEqual(["notes.txt"]);
});

it("does not hide the unsaved file when that cannot be read", async () => {
  await editNotes();
  await press(link("books"));
  await refresh(() => (unreadable = ["notes.txt"]));
  await press(row(/^notes/));
  expect(source()).toHaveValue("half typed");
});

// The ledger was read again too, and its error took the place of the page.
it("stays when it is chosen again after a Refresh that failed", async () => {
  await editNotes();
  unreadable = ["notes.txt"];
  await refresh(() => (server.down = true));
  await press(row(/^notes/));
  expect(source()).toHaveValue("half typed");
  expect(asksBeforeReload()).toBe(true);
});
