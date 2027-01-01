import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RefreshFailedPrintNotice } from "@/common/components/refresh-failed-print-notice";
import { Toaster } from "@/common/components/ui/sonner";
import { TooltipProvider } from "@/common/components/ui/tooltip";
import LedgerHoldingsPage from "@/features/ledger-data/holdings";
import { holdingsPricesStatement } from "@/features/ledger-data/holdings/holdings-statement";
import BalanceSheetPage from "@/features/reports/balance-sheet";
import { GetLatestLedgerCommitDocument } from "@/graphql/definitions";
import en from "@/i18n/locales/en";
import { LedgerOutOfDateIndicator } from "../ledger-out-of-date-indicator";

/**
 * w31-routine/735. A file or a printout leaves the page's messages behind. It
 * said nothing about its old figures while a failed read was tried again and
 * while the header said Out of date; the Holdings file never did. The pages,
 * their reads, the header's Refresh and the toaster are real.
 */

const { downloadBlob } = vi.hoisted(() => ({ downloadBlob: vi.fn() }));
vi.mock("@/common/lib/export/download-blob", () => ({ downloadBlob }));
vi.mock("@tanstack/react-router", () => ({
  useHydrated: () => true,
  useParams: () => ({ ledgerOwner: "demo", ledgerName: "books" }),
  useSearch: () => ({}),
  useNavigate: () => vi.fn(),
  useRouter: () => ({}),
  useBlocker: () => ({ status: "idle", reset: vi.fn(), proceed: vi.fn() }),
  ClientOnly: ({ children }: { children: ReactNode }) => <>{children}</>,
  Link: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerName: "Demo Books",
    primaryCurrency: "USD",
    ledgerData: { options: { title: "" }, favaOptions: {} },
  }),
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: "2016" },
  }),
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => null,
}));

const server = {
  sha: "one",
  cash: "4100",
  down: false,
  /** The page's reads that wait for an answer, while it is set. */
  held: undefined as (() => void)[] | undefined,
};

const tree = (account: string, amount: string) => ({
  __typename: "SerializableTreeNode",
  account,
  balance: { USD: amount },
  balanceChildren: { USD: amount },
  children: [],
  hasTxns: true,
  cost: null,
  costChildren: null,
});
const table = (names: string[], rows: unknown[][]) => ({
  queryShell: {
    resultType: "table",
    text: null,
    table: { types: names.map((name) => ({ name, dtype: "str" })), rows },
  },
});

function answer(name: string, variables: Record<string, unknown>) {
  switch (name) {
    case "GetLatestLedgerCommit":
      return { getLatestLedgerCommit: { sha: server.sha } };
    case "GetLedgerBalanceSheet":
      return {
        getLedgerBalanceSheet: {
          unrootedAccounts: null,
          netWorthData: [{ date: "2016-12-31", balance: { USD: server.cash } }],
          assetsData: [],
          liabilitiesData: [],
          equityData: [],
          assetsHierarchyData: tree("Assets", server.cash),
          liabilitiesHierarchyData: tree("Liabilities", "0"),
          equityHierarchyData: tree("Equity", `-${server.cash}`),
        },
      };
    case "QueryShell":
      return variables.query === holdingsPricesStatement
        ? table(["date", "currency", "rate", "quote"], [])
        : table(
            ["account", "units", "book_value", "currency", "cost_currency"],
            [
              [
                "Assets:Cash",
                { USD: server.cash },
                { USD: server.cash },
                "USD",
                "USD",
              ],
            ],
          );
    default:
      return { getLedgerAccountDirectives: [] };
  }
}

let client: ApolloClient;

const pass = (ms = 50) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));

async function open(Page: ComponentType) {
  render(
    <ApolloProvider client={client}>
      <TooltipProvider>
        <LedgerOutOfDateIndicator ledgerId="demo/books" />
        <RefreshFailedPrintNotice />
        <Page />
        <Toaster />
      </TooltipProvider>
    </ApolloProvider>,
  );
  await screen.findByRole("button", { name: /^Export/ });
  await pass();
}

/** Someone else changes the ledger, and the header hears of it. */
async function changeElsewhere() {
  server.sha = "two";
  server.cash = "7300";
  await act(async () => {
    await client.refetchQueries({ include: [GetLatestLedgerCommitDocument] });
  });
  return screen.findByRole("button", { name: en["common.outOfDateRefresh"] });
}

/** The reads that wait are answered, with those that follow. */
async function release() {
  const { held } = server;
  server.held = undefined;
  act(() => held?.forEach((respond) => respond()));
  await pass();
}

/** A statement prints a document of its own, with a line like the page's. */
const isPrinted = () =>
  screen
    .getAllByText(/^This printout may be out of date/)[0]
    .matches("[data-refresh-failed] *");

type File = (user: ReturnType<typeof userEvent.setup>) => Promise<void>;
const fromMenu =
  (item: "csv" | "markdown"): File =>
  async (user) => {
    await user.click(
      screen.getByRole("button", { name: en["reports.export.action"] }),
    );
    await user.click(await screen.findByText(en[`reports.export.${item}`]));
  };

/** What a file made now says: from when its figures are, and of their age. */
async function exported(file: File) {
  downloadBlob.mockClear();
  await file(userEvent.setup());
  await waitFor(() => expect(downloadBlob).toHaveBeenCalledOnce());
  // jsdom's Blob has no text().
  const text = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(downloadBlob.mock.calls[0][0] as Blob);
  });
  return {
    figures: ["4100", "7300"].filter((cash) =>
      text.replaceAll(",", "").includes(cash),
    ),
    old: text.includes("may be out of date: the ledger could not be refreshed"),
    printedAsOld: isPrinted(),
    text,
  };
}
const OLD = { figures: ["4100"], old: true, printedAsOld: true };
const FRESH = { old: false, printedAsOld: false };

beforeEach(() => {
  Object.assign(server, {
    sha: "one",
    cash: "4100",
    down: false,
    held: undefined,
  });
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName = "", variables }) =>
        new Observable((observer) => {
          const respond = () => {
            if (server.down) {
              observer.error(new TypeError("Failed to fetch"));
              return;
            }
            observer.next({ data: answer(operationName, variables) });
            observer.complete();
          };
          if (server.held && operationName !== "GetLatestLedgerCommit")
            server.held.push(respond);
          else setTimeout(respond);
        }),
    ),
  });
  // sonner follows the system colour scheme through matchMedia.
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});
afterEach(async () => {
  act(() => void toast.dismiss());
  await waitFor(() =>
    expect(document.querySelector("[data-sonner-toast]")).toBeNull(),
  );
  cleanup();
  client.stop();
  // The header's Out of date has gone with it.
  await pass();
  vi.unstubAllGlobals();
});

describe.each<[string, ComponentType, File]>([
  ["Balance Sheet's CSV", BalanceSheetPage, fromMenu("csv")],
  ["Balance Sheet's Markdown", BalanceSheetPage, fromMenu("markdown")],
  [
    "Holdings' CSV",
    LedgerHoldingsPage,
    (user) => user.click(screen.getByRole("button", { name: "Export CSV" })),
  ],
])("the %s, and the page on paper", (_name, Page, file) => {
  it("say that they may be old from a failed read until one has succeeded", async () => {
    await open(Page);
    expect(await exported(file)).toMatchObject({
      ...FRESH,
      figures: ["4100"],
    });

    const refresh = await changeElsewhere();
    server.down = true;
    fireEvent.click(refresh);
    const tryAgain = await screen.findByRole("button", { name: "Try Again" });
    await pass();
    expect(await exported(file)).toMatchObject(OLD);

    // The page is read again, and has no answer yet.
    server.held = [];
    fireEvent.click(tryAgain);
    await pass();
    expect(server.held).not.toHaveLength(0);
    expect(await exported(file)).toMatchObject(OLD);
    await release();
    expect(await exported(file)).toMatchObject(OLD);

    // The toast that was pressed is there for another 200 ms. A press that
    // meets it as it leaves reads nothing, so wait for the next one.
    await waitFor(() => expect(tryAgain).not.toBeInTheDocument());
    server.down = false;
    fireEvent.click(await screen.findByRole("button", { name: "Try Again" }));
    await pass();
    expect(await exported(file)).toMatchObject({
      ...FRESH,
      figures: ["7300"],
    });
  });

  it("say it while the header says Out of date, until its Refresh has worked", async () => {
    await open(Page);
    const refresh = await changeElsewhere();
    expect(await exported(file)).toMatchObject(OLD);

    server.held = [];
    fireEvent.click(refresh);
    await pass();
    expect(refresh).not.toBeInTheDocument();
    expect(server.held).not.toHaveLength(0);
    expect(await exported(file)).toMatchObject(OLD);

    await release();
    expect(await exported(file)).toMatchObject({
      ...FRESH,
      figures: ["7300"],
    });
  });
});

it("gives the Holdings file its notice in a last column that is always there", async () => {
  await open(LedgerHoldingsPage);
  const file: File = (user) =>
    user.click(screen.getByRole("button", { name: "Export CSV" }));
  const cells = ({ text }: { text: string }) =>
    text
      .replace("\uFEFF", "")
      .split("\n")
      .map((line) => line.slice(1, -1).split('","'));
  const fresh = cells(await exported(file));
  await changeElsewhere();
  const old = cells(await exported(file));

  expect(fresh[0].at(-1)).toBe("out_of_date_notice");
  expect(old[0]).toEqual(fresh[0]);
  expect(fresh[1].at(-1)).toBe("");
  expect(old[1]).toEqual([
    ...fresh[1].slice(0, -1),
    en["reports.export.outOfDateNotice"],
  ]);
});
