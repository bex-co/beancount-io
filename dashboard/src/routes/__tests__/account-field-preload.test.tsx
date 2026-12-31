/**
 * Every ledger page read the accounts ahead of time, but not the list that an
 * account field asks for, so the first field of a page started as a grey
 * placeholder (w31-routine/716). The real routes and pages run here; only the
 * network answers are stand-ins.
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
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
vi.mock("react-plaid-link", () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false, error: null }),
}));

const ANSWERS: LedgerServer["answers"] = {
  GetLedgerAccounts: { getLedgerAccounts: ["Assets:Cash"] },
  ListLedgers: { listLedgers: [] },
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

let server: LedgerServer;
let client: ApolloClient;
let router: ReturnType<typeof buildRouter>;
/** The `status` of each read of the accounts, in order. */
let reads: string[];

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

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
async function openPage(path: string, settle = 1000) {
  const url = `/ledger/alice/books${path}`;
  window.history.replaceState(null, "", url);
  router = buildRouter(url);
  await router.load();
  render(<RouterProvider router={router} />);
  await wait(settle);
}
/** Waits in steps shorter than an answer takes, so that none is missed. */
async function seen(find: () => Element | null | undefined) {
  for (let i = 0; i < 100 && !find(); i++) await wait(50);
  expect(find()).toBeTruthy();
}

const button = (name: string | RegExp) =>
  screen.getAllByRole("button", { name })[0];
const choose = (name: string, content: string) =>
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File([content], name)] },
  });

/** A field, or the placeholder in its place, goes by its label. */
const labelled = (label: string) => () =>
  screen.queryByText(label, { selector: "label" })?.parentElement;

/** Each page that opens an account field, and what brings its first one. */
const PAGES: [
  name: string,
  path: string,
  begin: () => Promise<void> | void,
  field: () => Element | null | undefined,
][] = [
  [
    "Add Budget",
    "/budget",
    () => void fireEvent.click(button(/Add.*budget/i)),
    labelled("Account"),
  ],
  [
    "Upload Receipt",
    "/receipt",
    () => choose("receipt.png", "png"),
    labelled("Expense Account"),
  ],
  [
    "Smart Import",
    "/import",
    async () => {
      choose(
        "bank.csv",
        "Date,Payee,Description,Amount\n2026-09-01,Cafe,Coffee,-4.50\n",
      );
      await seen(() => screen.queryByText("Coffee"));
      fireEvent.click(button(/Continue|Next/i));
    },
    labelled("Source Account"),
  ],
  [
    "Manage Banks",
    "/plaid-connections",
    () => void fireEvent.click(button("Edit")),
    labelled("Beancount Account"),
  ],
];
const placeholder = (field: Element) =>
  field.querySelector('[data-slot="skeleton"]');

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const scripted = createLedgerServer();
  server = scripted.server;
  server.answers = ANSWERS;
  reads = [];
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([
      new ApolloLink((operation, forward) => {
        if (operation.operationName === "GetLedgerAccounts") {
          reads.push(operation.variables.status ?? "all");
        }
        return forward(operation);
      }),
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
afterEach(() => {
  cleanup();
  client.stop();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each(PAGES)("%s", (_name, path, begin, field) => {
  it("has the accounts of its first field before that opens", async () => {
    await openPage(path);
    expect(reads.toSorted()).toEqual(["all", "open"]);

    server.delay = 300;
    await begin();
    await seen(field);
    expect(placeholder(field()!)).toBeNull();
    await wait(1000);
    expect(reads).toHaveLength(2);
  });

  it("reads no list for a field that a signed-out reader does not get", async () => {
    server.session = null;
    await openPage(path);
    expect(reads).toEqual(["all"]);
  });
});

it("asks for the accounts of the bank transactions along with them", async () => {
  server.delay = 300;
  await openPage("/link", 0);
  await seen(() => screen.queryByText("Cafe"));
  expect(placeholder(document.querySelector("tbody")!)).toBeNull();
  await wait(1000);
  expect(reads.toSorted()).toEqual(["all", "open"]);
});

it.each(["alice", null] as const)(
  "still opens the sidebar's account search without a request (%s)",
  async (session) => {
    server.session = session;
    await openPage("/documents");
    server.delay = 300;
    fireEvent.click(button("Search accounts..."));
    await seen(() => screen.queryByRole("option", { name: /Cash/ }));
    await wait(1000);
    // Documents has no account field, so it reads no list for one.
    expect(reads).toEqual(["all"]);
  },
);
