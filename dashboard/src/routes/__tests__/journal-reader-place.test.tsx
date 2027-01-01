/**
 * Back to a page of the Journal ended far from where the reader had left it:
 * the list was scrolled while it still waited for its rows, and was too short
 * for that (w31-routine/748). jsdom has no layout, so this holds the height
 * that the waiting list asks for. The app's own router and pages run here on
 * the browser's own history; only the network answers are stand-ins.
 */
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { RouterProvider } from "@tanstack/react-router";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getRouter } from "@/router";
import { createLedgerServer } from "@/test/ledger-server";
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

const apollo = vi.hoisted(() => ({ getClient: vi.fn() }));
vi.mock("@/common/apollo/client", () => apollo);

const LEDGER = "/ledger/alice/books";
const DOCUMENTS = `${LEDGER}/documents`;
const JOURNAL = `${LEDGER}/journal`;
const ACCOUNT = `${LEDGER}/account/Assets%3ACash?conversion=at_cost`;

const points = ["2026-07-31", "2026-08-31"].map((date) => ({
  date,
  balance: { USD: "9" },
}));
/** Each page of a journal starts with a row of its own: Cafe 1, Cafe 61. */
const journals = new ApolloLink((operation, forward) => {
  const { offset = 0 } = operation.variables.query ?? {};
  const row = offset + 1;
  const entry = {
    entry_hash: `h${row}`,
    directive_type: "Transaction",
    date: "2026-08-01",
    flag: "*",
    payee: `Cafe ${row}`,
    narration: "Coffee",
    tags: [],
    links: [],
    meta: { filename: "main.bean", lineno: row },
    postings: [],
  };
  const change = { USD: "-9" };
  const data = {
    GetLedgerJournal: {
      getLedgerJournal: { total: 150, is_empty: false, data: [entry] },
    },
    GetLedgerAccountJournal: {
      getLedgerAccountJournal: {
        with_children: false,
        account: "Assets:Cash",
        total: 150,
        items: [{ entry, change, balance: change }],
      },
    },
  }[operation.operationName!];
  if (!data) return forward(operation);
  return new Observable((observer) => {
    const timer = setTimeout(() => {
      observer.next({ data });
      observer.complete();
    }, 2000);
    return () => clearTimeout(timer);
  });
});

let client: ApolloClient;
let router: ReturnType<typeof getRouter>;

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** The page is drawn, and its rows are not there yet. */
const drawn = async () => {
  await wait(500);
  await act(() =>
    vi.waitFor(() => expect(router.state.isLoading).toBe(false), 5000),
  );
  await wait(200);
};
const go = async (href: string) => {
  act(() => void router.navigate({ href }));
  await drawn();
};
const row = (name: string) =>
  screen.queryByRole("button", { name: new RegExp(`^Open entry .*${name} `) });
const pane = () =>
  document.querySelector<HTMLElement>(
    '[data-scroll-restoration-id="ledger-content"]',
  )!;
/** What keeps the pane still, and how much taller than a screen it is. */
const waiting = () => {
  const shape = pane().querySelector("[data-disable-scroll-anchoring]");
  const height = shape?.className.match(
    /min-h-\[calc\(100svh\+var\((--[\w-]+)/,
  );
  return height && document.documentElement.style.getPropertyValue(height[1]);
};

// The app's router resets the scroll of its pane, which jsdom cannot.
Element.prototype.scrollTo = () => {};
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const { server, link } = createLedgerServer();
  server.answers = {
    GetLedgerAccounts: { getLedgerAccounts: ["Assets:Cash"] },
    GetLedgerAccountReport: {
      getLedgerAccountReport: {
        linechartData: points,
        intervalTotalsData: points,
        accountBalanceData: points,
      },
    },
  };
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([journals, link]),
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
  await wait(1000);
  cleanup();
  router.history.destroy();
  client.stop();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  { page: `${JOURNAL}?offset=60`, to: JOURNAL, what: "its first page" },
  { page: `${JOURNAL}?offset=60`, to: DOCUMENTS, what: "a write elsewhere" },
  { page: `${ACCOUNT}&offset=60`, to: ACCOUNT, what: "its first page" },
])("waits at its reader's place: $page after $what", async ({ page, to }) => {
  window.history.replaceState(null, "", DOCUMENTS);
  router = getRouter();
  await router.load();
  render(<RouterProvider router={router} />);
  await drawn();
  await go(page);
  expect(waiting()).toBe("0px");
  await wait(2000);
  expect(row("Cafe 61")).toBeVisible();
  expect(waiting()).toBeUndefined();

  pane().scrollTop = 4000;
  pane().dispatchEvent(new Event("scroll"));
  await wait(200);
  await go(to);
  // A write leaves nothing of the rows that were read before it.
  if (to === DOCUMENTS) client.cache.evict({ id: "ROOT_QUERY" });
  await wait(2000);

  pressBack();
  await drawn();
  expect(router.state.location.href).toBe(page);
  expect(row("Cafe 61")).toBeNull();
  expect(waiting()).toBe("4000px");
  await wait(2000);
  expect(row("Cafe 61")).toBeVisible();
});
