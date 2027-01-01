/**
 * Back from a second page of the Journal changed the list and left the entry
 * panel open over it (w31-routine/738). The app's own router and pages run here
 * on the browser's own history; only the network answers are stand-ins.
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
import { getRouter } from "@/router";
import { createLedgerServer, type LedgerServer } from "@/test/ledger-server";
import { pressBack } from "@/test/render-after-journal";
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
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => null,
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
const JOURNAL = `${LEDGER}/journal`;
const SECOND = `${JOURNAL}?offset=50`;
const ACCOUNT = `${LEDGER}/account/Assets%3ACash?conversion=at_cost`;
const TYPED = "half typed";

const entry = (row: number) => ({
  entry_hash: `h${row}`,
  directive_type: "Transaction",
  date: "2026-08-01",
  flag: "*",
  payee: `Cafe ${row}`,
  narration: "Coffee",
  tags: [],
  links: [],
  meta: { filename: "main.bean", lineno: row },
  postings: [
    { account: "Assets:Cash", units: { number: "-9", currency: "USD" } },
  ],
});
const points = ["2026-07-31", "2026-08-31"].map((date) => ({
  date,
  balance: { USD: "9" },
}));
/** Each page of a journal starts with a row of its own: Cafe 1, Cafe 51. */
const pages = new ApolloLink((operation, forward) => {
  const { offset = 0 } = operation.variables.query ?? {};
  const row = entry(offset + 1);
  const data = {
    GetLedgerJournal: {
      getLedgerJournal: { total: 150, is_empty: false, data: [row] },
    },
    GetLedgerAccountJournal: {
      getLedgerAccountJournal: {
        with_children: false,
        account: "Assets:Cash",
        total: 150,
        items: [{ entry: row, change: { USD: "-9" }, balance: { USD: "9" } }],
      },
    },
  }[operation.operationName!];
  if (!data) return forward(operation);
  return new Observable((observer) => {
    observer.next({ data });
    observer.complete();
  });
});

let server: LedgerServer;
let client: ApolloClient;
let router: ReturnType<typeof getRouter>;

const wait = (ms = 500) => act(() => vi.advanceTimersByTimeAsync(ms));
/** A page or panel that is opened for the first time loads its code too. */
async function until(check: () => void) {
  await wait();
  await act(() => vi.waitFor(check, 5000));
  await wait();
}
const settle = () => until(() => expect(router.state.isLoading).toBe(false));

async function visit(first: string, ...rest: string[]) {
  window.history.replaceState(null, "", first);
  router = getRouter();
  await router.load();
  render(<RouterProvider router={router} />);
  await settle();
  for (const href of rest) {
    act(() => void router.navigate({ href }));
    await settle();
  }
}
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
/** The address and the page the router shows are the same. */
const expectPage = (href: string) => {
  expect(window.location.pathname + window.location.search).toBe(href);
  expect(router.state.location.href).toBe(href);
};

const row = (name: string) =>
  screen.getByRole("button", { name: new RegExp(`^Open entry .*${name} `) });
// By its heading: a dialog has no name while another one covers it.
const panel = () =>
  screen
    .queryByRole("heading", { name: /^Cafe/, hidden: true })
    ?.closest<HTMLElement>('[role="dialog"]') ?? null;
const openPanel = async (name: string) => {
  await until(() => expect(row(name)).toBeVisible());
  await press(row(name));
  await until(() => expect(panel()).toBeVisible());
};

const source = () =>
  screen.getByRole("textbox", { name: "Source", hidden: true });
const type = async () => {
  // A phone shows the postings first, and the source behind a tap.
  await press(within(panel()!).getByRole("button", { name: /source/i }));
  fireEvent.change(source(), { target: { value: TYPED } });
  await settle();
};
const questions = () =>
  screen.queryAllByRole("dialog", { name: "Discard your edit?" });
const answer = (name: "Discard" | "Keep editing") =>
  press(within(questions()[0]).getByRole("button", { name }));

// The app's router resets the scroll of its pane, which jsdom cannot.
Element.prototype.scrollTo = () => {};
const width = window.innerWidth;
beforeEach(() => {
  window.innerWidth = 390;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const ledger = createLedgerServer();
  server = ledger.server;
  server.answers = {
    GetLedgerEntryContext: {
      getLedgerEntryContext: {
        slice: "saved\n",
        sha256sum: "s",
        entry: entry(1),
      },
    },
    GetLedgerAccounts: { getLedgerAccounts: ["Assets:Cash"] },
    GetLedgerAccountReport: {
      getLedgerAccountReport: {
        linechartData: points,
        intervalTotalsData: points,
        accountBalanceData: points,
      },
    },
    DeleteLedgerEntrySourceSlice: {
      deleteLedgerEntrySourceSlice: { message: "ok", entryHash: "h51" },
    },
    UpdateLedgerEntrySourceSlice: {
      updateLedgerEntrySourceSlice: { message: "ok", entryHash: "h2" },
    },
  };
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([pages, ledger.link]),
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
  cleanup();
  router.history.destroy();
  client.stop();
  window.innerWidth = width;
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Back with an untouched entry panel", () => {
  it.each([
    { page: "the Journal's second page", at: [JOURNAL, SECOND], name: "51" },
    {
      page: "the Journal, on a wide screen",
      at: [JOURNAL, SECOND],
      name: "51",
      wide: true,
    },
    { page: "the Journal's first page", at: [DOCUMENTS, JOURNAL], name: "1" },
    {
      page: "an account's second page",
      at: [ACCOUNT, `${ACCOUNT}&offset=50`],
      name: "51",
    },
  ])("closes it over $page, which stays", async ({ at, name, wide }) => {
    if (wide) window.innerWidth = 1440;
    const [before, page] = at;
    await visit(before, page);
    const moves = vi.fn();
    router.history.subscribe(moves);
    await openPanel(`Cafe ${name}`);
    await back();
    expect(panel()).toBeNull();
    expectPage(page);
    expect(moves).not.toHaveBeenCalled();
    expect(row(`Cafe ${name}`)).toHaveFocus();

    await back();
    expectPage(before);
    await jump(1);
    expectPage(page);
    expect(panel()).toBeNull();
  });

  it("closes it when Forward or a longer jump changes the page", async () => {
    await visit(JOURNAL, SECOND, `${JOURNAL}?offset=100`);
    await openPanel("Cafe 101");
    await jump(-2);
    expectPage(JOURNAL);
    expect(panel()).toBeNull();

    await openPanel("Cafe 1");
    await jump(1);
    expectPage(SECOND);
    expect(panel()).toBeNull();
  });
});

describe("Back with typed text in the entry panel", () => {
  it.each([
    {
      to: "another page of the Journal",
      before: JOURNAL,
      page: SECOND,
      name: "51",
    },
    {
      to: "another page of the ledger",
      before: DOCUMENTS,
      page: JOURNAL,
      name: "1",
    },
  ])("asks once before $to", async ({ before, page, name }) => {
    await visit(before, page);
    await openPanel(`Cafe ${name}`);
    await type();
    await back();
    expect(questions()).toHaveLength(1);
    await answer("Keep editing");
    expect(questions()).toHaveLength(0);
    expectPage(page);
    expect(source()).toHaveValue(TYPED);

    await back();
    expect(questions()).toHaveLength(1);
    await answer("Discard");
    expect(questions()).toHaveLength(0);
    expect(panel()).toBeNull();
    expectPage(before);
    await jump(1);
    expectPage(page);
    expect(panel()).toBeNull();
  });
});

describe("Back while the entry panel writes", () => {
  const save = async () => {
    await type();
    await press(within(panel()!).getByRole("button", { name: "Save" }));
  };
  const remove = async () => {
    await press(within(panel()!).getByRole("button", { name: "Delete" }));
    const confirm = within(screen.getByRole("alertdialog"));
    await press(confirm.getByRole("button", { name: "Delete entry" }));
  };

  it.each([
    { write: "a save", start: save },
    { write: "a delete", start: remove },
  ])("waits for $write without a question", async ({ start }) => {
    await visit(JOURNAL, SECOND);
    await openPanel("Cafe 51");
    server.delay = 5000;
    await start();
    await back();
    expect(questions()).toHaveLength(0);
    expect(panel()).toBeVisible();
    expectPage(SECOND);

    await wait(5000);
    expect(panel()).toBeNull();
    expectPage(SECOND);
  });
});

describe('Back while the entry panel asks "Delete entry"', () => {
  const asked = () => screen.queryByRole("alertdialog");
  const remove = () =>
    within(panel()!).getByRole("button", { name: "Delete", hidden: true });
  const ask = async () => {
    if (!screen.queryByRole("textbox", { name: "Source" })) {
      await press(within(panel()!).getByRole("button", { name: /source/i }));
    }
    await press(remove());
    expect(asked()).toHaveAccessibleName("Delete entry");
  };
  const expectNothingDeleted = () =>
    expect(server.requests).not.toContain("DeleteLedgerEntrySourceSlice");

  it.each([
    { page: "the Journal", at: [JOURNAL, SECOND] },
    {
      page: "the Journal, on a wide screen",
      at: [JOURNAL, SECOND],
      wide: true,
    },
    { page: "an account", at: [ACCOUNT, `${ACCOUNT}&offset=50`] },
  ])("closes one thing at a time over $page", async ({ at, wide }) => {
    if (wide) window.innerWidth = 1440;
    const [before, page] = at;
    await visit(before, page);
    await openPanel("Cafe 51");
    await ask();
    await back();
    expect(asked()).toBeNull();
    expect(panel()).toBeVisible();
    expect(remove()).toHaveFocus();
    expectPage(page);

    await back();
    expect(panel()).toBeNull();
    expectPage(page);
    await back();
    expectPage(before);
    expectNothingDeleted();
  });

  it("keeps typed text, and asks about it on the next Back", async () => {
    await visit(JOURNAL, SECOND);
    await openPanel("Cafe 51");
    await type();
    await ask();
    await back();
    expect(asked()).toBeNull();
    expect(questions()).toHaveLength(0);
    expect(source()).toHaveValue(TYPED);

    await back();
    expect(questions()).toHaveLength(1);
    await answer("Keep editing");
    expect(source()).toHaveValue(TYPED);
    expectPage(SECOND);
    expectNothingDeleted();
  });

  it("closes both when a longer jump changes the page", async () => {
    await visit(DOCUMENTS, JOURNAL, SECOND);
    await openPanel("Cafe 51");
    await ask();
    await jump(-2);
    expectPage(DOCUMENTS);
    expect(asked()).toBeNull();
    expect(panel()).toBeNull();
    expectNothingDeleted();
  });

  it("leaves an entry's own page, where the question covers no panel", async () => {
    await visit(JOURNAL, `${LEDGER}/entry/h1`);
    await press(screen.getByRole("button", { name: "Delete" }));
    expect(asked()).toBeVisible();
    await back();
    expectPage(JOURNAL);
    expect(asked()).toBeNull();
    expectNothingDeleted();
  });
});
