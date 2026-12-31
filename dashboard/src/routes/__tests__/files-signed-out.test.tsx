/**
 * Files keeps an unsaved file while its user opens folders and other files.
 * Once the session had ended, that move dropped the request to sign in again:
 * a private ledger went to the sign-in page without the draft, and on a public
 * one signing in again no longer brought Save back (w31-routine/726). The real
 * routes, pages, Refresh, session link and Apollo cache run here; only the
 * network answers and the code editor are stand-ins.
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
import { createSessionLink } from "@/common/apollo/links/session-link";
import { base64Encode } from "@/common/lib/utils/encode";
import {
  hardNavigate,
  reloadPage,
} from "@/common/lib/navigation/hard-navigate";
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

const LEDGER = "alice/books";
const FILES = `/ledger/${LEDGER}/files`;
const NOTES = `${FILES}/blob/main/notes.txt`;
const LEDGERS = ["public", "private"] as const;

let server: LedgerServer;
let client: ApolloClient;
let router: ReturnType<typeof buildRouter>;

const entry = (path: string, type: "file" | "dir" = "file") => ({
  name: path.split("/").at(-1),
  path,
  type,
  sha: `${path}-1`,
  size: 9,
});

/** The ledger holds `notes.txt`, `other.txt` and `docs/inner.txt`. */
const files = new ApolloLink((operation, forward) => {
  const { path = "", dirPath } = operation.variables;
  const content = base64Encode(`saved ${path}\n`);
  server.answers = {
    GetLedgerFile: { getLedgerFile: { ...entry(path), content } },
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
const row = (name: RegExp) => screen.getByRole("treeitem", { name });
const source = () => screen.queryByRole("textbox", { name: "Source" });
const question = () => screen.queryByRole("dialog", { name: /unsaved/i });
const notice = () => screen.queryByText(/signed out.*save what you typed/i);
/** The sidebar's, which each page of the ledger has for whoever may write. */
const newEntry = () => link("Add new journal entry");
const at = () => router.state.location.pathname;

async function press(element: HTMLElement | null) {
  fireEvent.click(element!);
  await settle();
}
async function type(value: string) {
  fireEvent.change(source()!, { target: { value } });
  await settle();
}
async function openPage(url: string, ledger: (typeof LEDGERS)[number]) {
  server.public = ledger === "public";
  window.history.replaceState(null, "", url);
  router = buildRouter(url);
  await router.load();
  render(<RouterProvider router={router} />);
  await settle(1000);
}
async function editNotes(ledger: (typeof LEDGERS)[number]) {
  await openPage(NOTES, ledger);
  await type("half typed");
}
/** Someone changed the ledger, and the header's Refresh finds no session. */
async function refreshSignedOut() {
  server.head += "+";
  await settle(31_000);
  server.session = null;
  await press(button(/^Out of date/));
}
/** Back from the tab with the sign-in page. */
async function comeBack(session: LedgerServer["session"]) {
  server.session = session;
  fireEvent.focus(window);
  await settle();
}
/** The ledger's name above the tree is the way to its first folder. */
async function openFolder() {
  await press(link("books"));
  expect(at()).toBe(`${FILES}/tree/main`);
}
async function leaveWithoutSaving() {
  await press(
    within(question()!).getByRole("button", { name: "Leave Without Saving" }),
  );
}

/** The page is still alice's, and asks her to sign in again. */
function expectAsked() {
  expect(notice()).toBeVisible();
  expect(button("User menu")).toBeVisible();
  expect(newEntry()).toBeVisible();
  expect(question()).toBeNull();
  expect(hardNavigate).not.toHaveBeenCalled();
}
async function expectSaves() {
  expect(notice()).toBeNull();
  expect(source()).toHaveValue("half typed");
  server.requests = [];
  await press(button("Save"));
  expect(server.requests).toContain("UpdateLedgerFile");
  expect(unsavedFiles(LEDGER)).toEqual([]);
  expect(hardNavigate).not.toHaveBeenCalled();
  expect(reloadPage).not.toHaveBeenCalled();
}
/** Nobody is signed in, and nothing asks to stay any more. */
function expectSignedOut(ledger: (typeof LEDGERS)[number]) {
  expect(question()).toBeNull();
  expect(notice()).toBeNull();
  expect(newEntry()).toBeNull();
  if (ledger === "public") expect(link(/^Log In/)).toBeVisible();
  else {
    // From a page's loader, or from its own read.
    const [next = router.state.location.href] =
      vi.mocked(hardNavigate).mock.lastCall ?? [];
    expect(next).toMatch(/^\/auth\/login\?next=/);
  }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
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
  await wait(1000);
  cleanup();
  discardFileDrafts(LEDGER);
  client.stop();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each(LEDGERS)(
  "an unsaved file of a %s ledger, once the session has ended",
  (ledger) => {
    it.each([
      ["a folder", openFolder, "tree/main"],
      ["another file", () => press(row(/^other/)), "blob/main/other.txt"],
      ["Upload Files", () => press(link("Upload Files")), "upload/main"],
    ])("goes along to %s and back", async (_, open, path) => {
      await editNotes(ledger);
      await refreshSignedOut();
      expectAsked();
      await open();
      expect(at()).toBe(`${FILES}/${path}`);
      expectAsked();
      act(() => router.history.back());
      await settle();
      expect(source()).toHaveValue("half typed");
      expectAsked();
      await comeBack("alice");
      await expectSaves();
    });

    it("can be saved after its user signed in beside a folder", async () => {
      await editNotes(ledger);
      await refreshSignedOut();
      await openFolder();
      await comeBack("alice");
      expect(notice()).toBeNull();
      // What the page was refused is there now, in the tree and beside it.
      await press(link(/^docs/));
      expect(link(/^inner\.txt/)).toBeVisible();
      await press(row(/^notes/));
      await expectSaves();
    });

    it("can be saved when a folder was opened before that was known", async () => {
      await editNotes(ledger);
      await refreshSignedOut();
      Object.assign(server, { session: "alice", delay: 300 });
      fireEvent.focus(window);
      await wait(100);
      await openFolder();
      expect(notice()).toBeNull();
      await press(row(/^notes/));
      await expectSaves();
    });

    it("is asked about once when Files is left, and then forgotten", async () => {
      await editNotes(ledger);
      await refreshSignedOut();
      await openFolder();
      await press(link("Journal"));
      expect(question()).toBeVisible();
      expect(at()).toBe(`${FILES}/tree/main`);
      await leaveWithoutSaving();
      expect(unsavedFiles(LEDGER)).toEqual([]);
      expectSignedOut(ledger);
    });

    it("goes when somebody else signs in beside a folder", async () => {
      await editNotes(ledger);
      await refreshSignedOut();
      await openFolder();
      await comeBack("bob");
      expect(reloadPage).toHaveBeenCalledOnce();
      expect(document.body).toHaveTextContent("");
    });

    it("has no Save when its user may no longer write", async () => {
      await editNotes(ledger);
      await refreshSignedOut();
      await openFolder();
      server.writable = false;
      await comeBack("alice");
      expect(newEntry()).toBeNull();
      expect(link("Create File")).toBeNull();
      await press(row(/^notes/));
      expect(source()).toHaveValue("half typed");
      expect(source()).toHaveAttribute("readonly");
      expect(button("Save")).toBeNull();
    });

    describe("beside a new file", () => {
      async function startNewFile() {
        await press(link("Create File"));
        const field = document.querySelector("input[data-new-file-name]")!;
        fireEvent.change(field, { target: { value: "new.txt" } });
        await settle();
        fireEvent.keyDown(field, { key: "Enter" });
        await settle();
        await type("started");
      }

      it("stays when the new one is given up for a folder", async () => {
        await editNotes(ledger);
        await startNewFile();
        await refreshSignedOut();
        expectAsked();
        await press(link("books"));
        expect(question()).toHaveTextContent("new.txt");
        await leaveWithoutSaving();
        expect(at()).toBe(`${FILES}/tree/main`);
        expectAsked();
        expect(unsavedFiles(LEDGER)).toEqual(["notes.txt"]);
      });

      it("is not there, so the new one leaves nothing to ask", async () => {
        await openPage(NOTES, ledger);
        await startNewFile();
        await refreshSignedOut();
        expectAsked();
        await press(link("books"));
        await leaveWithoutSaving();
        expectSignedOut(ledger);
      });
    });
  },
);

it("stays beside a file that is the first to find that the session has ended", async () => {
  await editNotes("private");
  server.session = null;
  await press(row(/^other/));
  expect(at()).toBe(`${FILES}/blob/main/other.txt`);
  expectAsked();
  await comeBack("alice");
  expect(source()).toHaveValue("saved other.txt\n");
  expect(unsavedFiles(LEDGER)).toEqual(["notes.txt"]);
});

// The ledger was read again, refused, and the page went to the sign-in page.
it.each([
  ["a file", "files/blob/main/notes.txt", "Source", () => row(/^notes/)],
  ["a setting", "settings", "Description", () => link("Ledger Settings")],
])(
  "%s stays when its own page is chosen again",
  async (_, page, name, itself) => {
    await openPage(`/ledger/${LEDGER}/${page}`, "private");
    const field = () => screen.queryByRole("textbox", { name });
    fireEvent.change(field()!, { target: { value: "half typed" } });
    await refreshSignedOut();
    await press(itself());
    expect(field()).toHaveValue("half typed");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expectAsked();
  },
);
