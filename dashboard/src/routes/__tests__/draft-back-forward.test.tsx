/**
 * After Back or Forward and "Keep editing" the address could name another page
 * than the one on screen, and a reload opened that page without the typed text
 * (w31-routine/747). The app's own router, pages and guards run here on the
 * browser's own history; only the network answers and the code editor are
 * stand-ins.
 */
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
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
import { base64Encode } from "@/common/lib/utils/encode";
import { discardFileDrafts } from "@/features/ledger-editor/shared/hooks/use-file-drafts";
import { syncLanguageInUrl } from "@/i18n/sync-language-search-param";
import { getRouter } from "@/router";
import { createLedgerServer } from "@/test/ledger-server";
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

const apollo = vi.hoisted(() => ({ getClient: vi.fn() }));
vi.mock("@/common/apollo/client", () => apollo);

const LEDGER = "/ledger/alice/books";
const DOCUMENTS = `${LEDGER}/documents`;
const ERRORS = `${LEDGER}/errors`;
const EVENTS = `${LEDGER}/events`;
const GALLERY = "/ledger-gallery";
const TYPED = "half typed";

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
  postings: [
    { account: "Assets:Cash", units: { number: "-9", currency: "USD" } },
  ],
};
/** The Journal's one row. */
const journal = new ApolloLink((operation, forward) => {
  if (operation.operationName !== "GetLedgerJournal") return forward(operation);
  const answer = { total: 1, is_empty: false, data: [entry] };
  return new Observable((observer) => {
    observer.next({ data: { getLedgerJournal: answer } });
    observer.complete();
  });
});
const file = (path: string) => ({
  name: path,
  path,
  type: "file",
  sha: path,
  size: 6,
  encoding: "base64",
  content: base64Encode("saved\n"),
});

let client: ApolloClient;
let router: ReturnType<typeof getRouter>;

const wait = (ms = 500) => act(() => vi.advanceTimersByTimeAsync(ms));
/** A page or dialog that is opened for the first time loads its code too. */
async function until(check: () => void) {
  await wait();
  await act(() => vi.waitFor(check, 5000));
  await wait();
}
const settle = () => until(() => expect(router.state.isLoading).toBe(false));
const go = async (href: string) => {
  act(() => void router.navigate({ href }));
  await settle();
};
/** Back, Forward, or a long press on either of them. */
const step = async (by: number) => {
  act(() => window.history.go(by));
  await settle();
};
const press = async (element: HTMLElement) => {
  fireEvent.click(element);
  await settle();
};

/** The address and the page the router shows are the same. */
const expectPage = (href: string) => {
  expect(window.location.pathname + window.location.search).toBe(href);
  expect(router.state.location.href).toBe(href);
};
const questions = () =>
  screen.queryAllByRole("dialog", { name: /^(Discard|Unsaved)/ });
const answer = (name: RegExp) =>
  press(within(questions()[0]).getByRole("button", { name }));
const keep = () => answer(/^(Keep editing|Stay)$/);
const discard = () => answer(/^(Discard|Leave Without Saving)$/);

// `hidden`, since a dialog covers the page.
const source = () =>
  screen.getByRole("textbox", { name: "Source", hidden: true });
const type = async (element: HTMLElement, value = TYPED) => {
  element.focus();
  fireEvent.change(element, { target: { value } });
  await settle();
};

interface Draft {
  path: string;
  open?: () => Promise<void>;
  field: () => HTMLElement;
}
const SETTINGS: Draft = {
  path: `${LEDGER}/settings`,
  field: () =>
    screen.getByRole("textbox", { name: "Description", hidden: true }),
};
const ENTRY: Draft = { path: `${LEDGER}/entry/h1`, field: source };
const PANEL: Draft = {
  path: `${LEDGER}/journal`,
  open: async () => {
    const row = () => screen.getByRole("button", { name: /^Open entry/ });
    await until(() => expect(row()).toBeVisible());
    await press(row());
    await until(() => expect(source()).toBeVisible());
  },
  field: source,
};
const FILE: Draft = {
  path: `${LEDGER}/files/blob/main/a.bean?editMode=true`,
  field: source,
};
/** One page for each guard that asks. */
const DRAFTS: [string, Draft][] = [
  ["Ledger Settings", SETTINGS],
  ["an entry", ENTRY],
  ["an entry over the Journal", PANEL],
  ["a file", FILE],
  [
    "Create File",
    {
      path: `${LEDGER}/files/new/main`,
      field: () =>
        document.querySelector<HTMLElement>("input[data-new-file-name]")!,
    },
  ],
  [
    "Open Account",
    {
      path: `${LEDGER}/accounts?action=open-account`,
      field: () => within(panel("Open Account")).getAllByRole("textbox")[0],
    },
  ],
];
const panel = (name: string) =>
  screen.getByRole("dialog", { name, hidden: true });

async function visit(...pages: string[]) {
  const [first, ...rest] = pages;
  window.history.replaceState(null, "", first);
  router = getRouter();
  await router.load();
  render(<RouterProvider router={router} />);
  await settle();
  for (const href of rest) await go(href);
}
async function begin(draft: Draft) {
  await draft.open?.();
  await type(draft.field());
}
/** With pages to go back to, and pages to go forward to. */
async function beginInTheMiddle(draft: Draft) {
  await visit(DOCUMENTS, ERRORS, draft.path, EVENTS, GALLERY);
  await step(-2);
  await begin(draft);
}

// The app's router resets the scroll of its pane, which jsdom cannot.
Element.prototype.scrollTo = () => {};
const width = window.innerWidth;
beforeEach(() => {
  window.innerWidth = 1440;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const { server, link } = createLedgerServer();
  server.answers = {
    GetLedgerEntryContext: {
      getLedgerEntryContext: { slice: "saved\n", sha256sum: "s", entry },
    },
    GetLedgerAccounts: { getLedgerAccounts: ["Assets:Cash"] },
    GetLedgerFile: { getLedgerFile: file("a.bean") },
    GetLedgerDirContent: {
      getLedgerDirContent: [file("a.bean"), file("b.bean")],
    },
    ListLedgers: { listLedgers: [] },
  };
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([journal, link]),
  });
  apollo.getClient.mockReturnValue(client);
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
  router.history.destroy();
  discardFileDrafts("alice/books");
  client.stop();
  window.innerWidth = width;
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each(DRAFTS)("%s", (_name, draft) => {
  it("keeps its address and its text, and leaves once on Discard", async () => {
    await beginInTheMiddle(draft);
    const page = router.state.location.href;
    // Two Backs, Forward, and a long press on either; each asks again.
    for (const steps of [[-1, -1], [1], [-2], [2]]) {
      for (const by of steps) {
        await step(by);
        expect(questions()).toHaveLength(1);
        expectPage(page);
      }
      await keep();
      expect(questions()).toHaveLength(0);
      expectPage(page);
      expect(draft.field()).toHaveValue(TYPED);
      expect(draft.field()).toHaveFocus();
    }

    // A second Back is no step further: it leaves the same page.
    await step(-1);
    await step(-1);
    await discard();
    expect(questions()).toHaveLength(0);
    expectPage(ERRORS);
    await step(1);
    expectPage(page);
    await step(1);
    expectPage(EVENTS);
  });

  it("goes where the last step led", async () => {
    await beginInTheMiddle(draft);
    await step(-1);
    await step(2);
    await discard();
    expect(questions()).toHaveLength(0);
    expectPage(GALLERY);
  });
});

describe("one question at a time", () => {
  it("is shared by Close and Back in the entry panel", async () => {
    await visit(ERRORS, PANEL.path);
    await begin(PANEL);
    const close = within(
      source().closest<HTMLElement>('[role="dialog"]')!,
    ).getByRole("button", { name: "Close" });
    close.focus();
    await press(close);
    expect(questions()).toHaveLength(1);
    await step(-1);
    expect(questions()).toHaveLength(1);
    await keep();
    expect(questions()).toHaveLength(0);
    expectPage(PANEL.path);
    expect(source()).toHaveValue(TYPED);
    expect(close).toHaveFocus();

    // Close alone still closes only the panel.
    await press(close);
    await discard();
    expect(screen.queryByRole("textbox", { name: "Source" })).toBeNull();
    expectPage(PANEL.path);
  });

  it("is asked for an entry and the dialog in front of it", async () => {
    await visit(ERRORS, ENTRY.path);
    await begin(ENTRY);
    await press(screen.getByRole("combobox", { name: /switch ledger/ }));
    await press(screen.getByText("Create Ledger"));
    const name = () =>
      screen.getByRole("textbox", { name: "Ledger Name", hidden: true });
    await until(() => expect(name()).toBeVisible());
    await type(name(), "travel");
    await step(-1);
    expect(questions()).toHaveLength(1);
    await discard();
    expect(questions()).toHaveLength(0);
    expectPage(ERRORS);
  });
});

it("does not take another language for a way out of an entry", async () => {
  await visit(ENTRY.path);
  await begin(ENTRY);
  // What choosing a language does to the address.
  act(() => syncLanguageInUrl("en"));
  await settle();
  expect(questions()).toHaveLength(0);
  expectPage(`${ENTRY.path}?lang=en`);
  expect(source()).toHaveValue(TYPED);
});

it("keeps the way back after a file is opened from the question", async () => {
  const other = `${LEDGER}/files/blob/main/b.bean`;
  await visit(ERRORS, FILE.path);
  await begin(FILE);
  await go(other);
  await step(-2);
  await press(within(questions()[0]).getByRole("link", { name: "a.bean" }));
  expectPage(FILE.path);
  await step(-1);
  expectPage(other);
  await step(-1);
  expectPage(FILE.path);
});
