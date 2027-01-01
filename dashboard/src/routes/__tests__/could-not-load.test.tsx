/**
 * The links that people share, opened while the server does not answer them,
 * go on by themselves once it does, as the pages do that wait for who is
 * signed in (w31-routine/721, 739). The app's own router and routes run here;
 * only the network answers are scripted.
 */
import { ApolloClient, InMemoryCache } from "@apollo/client";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRouter } from "@/router";
import { createLedgerServer, type LedgerServer } from "@/test/ledger-server";
import { stubLocalStorage } from "@/test/stub-local-storage";
import { matchesViewport } from "@/test/viewport-media";

const boundary = vi.hoisted(() => ({ getClient: vi.fn() }));

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@/common/apollo/client", () => ({ getClient: boundary.getClient }));
vi.mock("@/common/root-route/shell-component", () => ({
  ShellComponent: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@tanstack/react-devtools", () => ({ TanStackDevtools: () => null }));
vi.mock("@tanstack/react-router-devtools", () => ({
  TanStackRouterDevtoolsPanel: () => null,
}));
// What these pages show is not the matter here.
vi.mock("@/features/reports/account", () => ({
  default: () => <h1>The account</h1>,
}));
vi.mock("@/features/journal/pages/entry-page", () => ({
  default: () => <h1>The entry</h1>,
}));
vi.mock("@/features/git/commits/pages/commit-detail-page", () => ({
  default: () => <h1>The commit</h1>,
}));
vi.mock("@/features/git/pull-requests/pages/pr-review-page", () => ({
  default: () => <h1>The pull request</h1>,
}));
vi.mock("@/features/ledger-editor/file-editor", () => ({
  default: () => <h1>The file</h1>,
}));

let server: LedgerServer;
let client: ApolloClient;
let router: ReturnType<typeof getRouter>;

const settle = (ms = 500) => act(() => vi.advanceTimersByTimeAsync(ms));

async function openPage(url: string) {
  router = getRouter();
  const history = createMemoryHistory({ initialEntries: [url] });
  router.update({ history, isServer: false });
  // Loads the page's code too, which takes real time.
  await router.load();
  render(<RouterProvider router={router} />);
  await settle(1000);
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const scripted = createLedgerServer();
  server = scripted.server;
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: scripted.link,
  });
  boundary.getClient.mockReturnValue(client);
  stubLocalStorage({});
  // The router returns the ledger's pane to its top; jsdom cannot scroll.
  Element.prototype.scrollTo = vi.fn();
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matchesViewport(query),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(async () => {
  await settle(1000);
  cleanup();
  client.stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const LEDGER = "/ledger/alice/books";
const ENTRY = `${LEDGER}/entry/hash`;
const entry = { getLedgerEntryContext: { entry: { type: "Transaction" } } };
const heading = () => screen.getByRole("heading", { level: 1 });
/** The server answers again, and nobody presses anything. */
async function expectToGoOnTo(title: string) {
  server.lost = [];
  await settle(31_000);
  // The page's code may still have to load, which takes real time.
  await screen.findByText(title);
  expect(heading()).toHaveTextContent(title);
}
const alert = () => screen.getByRole("alert");

describe.each([
  {
    operation: "GetLedgerAccounts",
    path: `${LEDGER}/account/Assets:Cash`,
    answer: { getLedgerAccounts: ["Assets:Cash"] },
    title: "The account",
  },
  {
    operation: "GetLedgerEntryContext",
    path: ENTRY,
    answer: entry,
    title: "The entry",
  },
  {
    operation: "GetCommitDetails",
    path: `${LEDGER}/commit/one`,
    answer: { getCommitDetails: { sha: "one" } },
    title: "The commit",
  },
  {
    operation: "GetPullRequestDetails",
    path: `${LEDGER}/pull/7`,
    answer: { getPullRequestDetails: { number: 7 } },
    title: "The pull request",
  },
  {
    operation: "GetLedgerFile",
    path: `${LEDGER}/files/blob/main/main.bean`,
    answer: { getLedgerFile: { path: "main.bean" } },
    title: "The file",
  },
])("$path", ({ operation, path, answer, title }) => {
  it("says so within the ledger, and goes on without a click", async () => {
    server.answers[operation] = answer;
    server.lost = [operation];
    await openPage(path);
    expect(heading()).toHaveTextContent("Something went wrong");
    expect(alert()).toHaveTextContent(/Connection problem/);
    expect(heading().closest("[data-ledger-layout]")).not.toBeNull();
    expect(document.title).toBe("Error");

    await expectToGoOnTo(title);
    expect(router.state.location.pathname).toBe(path);
  });
});

it("goes on to the page of an entry that is not there", async () => {
  server.lost = ["GetLedgerEntryContext"];
  await openPage(ENTRY);
  await expectToGoOnTo("Entry not found in books");
});

it("goes on from a ledger that could not be read either", async () => {
  server.answers.GetLedgerEntryContext = entry;
  server.lost = ["GetLedger"];
  await openPage(ENTRY);
  expect(screen.getByRole("button", { name: "Try Again" })).toBeVisible();
  expect(heading().closest("[data-ledger-layout]")).toBeNull();
  await expectToGoOnTo("The entry");
});

describe("a ledger whose service is down (w31-routine/749)", () => {
  const UNAVAILABLE =
    "The service is temporarily unavailable. Please try again shortly.";
  beforeEach(() => {
    server.answers.GetLedgerEntryContext = entry;
    server.lost = ["GetLedger"];
    server.failure = () =>
      new CombinedGraphQLErrors({
        errors: [
          {
            message: "Ledger API is temporarily unavailable",
            extensions: { code: "SERVICE_UNAVAILABLE" },
          },
        ],
      });
  });
  /** The title that the routes give the tab: the last one counts. */
  const title = () =>
    router.state.matches
      .flatMap(({ meta }) => meta ?? [])
      .findLast((tag) => tag?.title)?.title;
  const expectToSaySo = () => {
    expect(screen.getByText(UNAVAILABLE)).toBeVisible();
    expect(screen.queryByText(/unexpected/)).toBeNull();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeVisible();
    expect(title()).toBe("Error");
  };

  it("says so, and goes on without a click", async () => {
    await openPage(ENTRY);
    expectToSaySo();
    await settle(31_000);
    expectToSaySo();
    await expectToGoOnTo("The entry");
    expect(title()).toBe("Entry - books");
  });

  it("says so as well when the server has loaded the page", async () => {
    router = getRouter();
    const history = createMemoryHistory({ initialEntries: [ENTRY] });
    router.update({ history, isServer: false });
    await router.load();
    // Of the error the browser gets the message, and the key of its words.
    Object.assign(router, { ssr: {} });
    const failed = router.state.matches.find(
      ({ status }) => status === "error",
    )!;
    const error = new Error("Synthetic message");
    router.updateMatch(failed.id, (match) => ({ ...match, error }));
    await act(() =>
      router.options.hydrate!({
        language: "en",
        translation: undefined,
        apolloState: client.cache.extract() as Record<string, string>,
        errorKey: "common.errors.serviceUnavailable",
      }),
    );
    render(<RouterProvider router={router} />);
    await settle(1000);
    expectToSaySo();
    await expectToGoOnTo("The entry");
  });
});

it("goes on to an attachment, once", async () => {
  const downloadUrl = "https://files.example.test/receipt.pdf";
  server.answers.GetLedgerAssetDownloadUrl = {
    getLedgerAssetDownloadUrl: { downloadUrl },
  };
  server.lost = ["GetLedgerAssetDownloadUrl"];
  await openPage("/ledger_assets/1/static/receipt.pdf");
  const title = within(alert()).getByRole("heading");
  await settle(31_000);
  expect(title).toBeVisible();
  const navigate = vi.spyOn(router, "navigate").mockResolvedValue();
  server.lost = [];
  // A file that the browser saves leaves this page where it is.
  await settle(95_000);
  expect(navigate).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ href: downloadUrl }),
  );
});

it("keeps the words that the server had for the failure", async () => {
  server.lost = ["GetLedgerEntryContext"];
  router = getRouter();
  const history = createMemoryHistory({ initialEntries: [ENTRY] });
  router.update({ history, isServer: false });
  await router.load();
  // The server has loaded the page, so the browser does not do it again.
  Object.assign(router, { ssr: {} });
  // Of an error on the server the browser gets the message.
  const failed = router.state.matches.at(-1)!;
  const error = new Error("Response not successful: Received status code 502");
  router.updateMatch(failed.id, (match) => ({ ...match, error }));
  await act(() =>
    router.options.hydrate!({
      language: "en",
      translation: undefined,
      apolloState: client.cache.extract() as Record<string, string>,
      errorKey: "common.errors.serviceUnavailable",
    }),
  );
  render(<RouterProvider router={router} />);
  await settle(1000);
  expect(alert()).toHaveTextContent(
    "The service is temporarily unavailable. Please try again shortly.",
  );
});
