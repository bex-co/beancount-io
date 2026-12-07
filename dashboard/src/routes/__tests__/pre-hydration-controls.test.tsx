// @vitest-environment node
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { createRouter } from "@tanstack/react-router";
import {
  createRequestHandler,
  defaultRenderHandler,
} from "@tanstack/react-router/ssr/server";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { routeTree } from "@/routeTree.gen";

/**
 * A control the server renders enabled but that only acts once React has
 * hydrated drops every click and keystroke made before then: 6–7 s on a slow
 * phone, with nothing to say the input was ignored. Items have gated such
 * controls one at a time (w4/209, w4/211, w4/1101, w3-routine/673 and more). This
 * guard (w3-routine/674) serves the main ledger pages through the real route tree,
 * loaders and SSR boundary, and fails on any control in the server HTML that a
 * reader can operate but that is neither a real link nor disabled until
 * hydration.
 *
 * Fix a failure the way the dashboard already does: `const hydrated =
 * useHydrated()` from `@tanstack/react-router` and `disabled={!hydrated}`,
 * keeping the control's name and state in the server HTML; or, for a control
 * whose only job is to navigate, a real link (`<Button asChild><Link …>`).
 */

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
// The document shell only adds scripts and head tags around the page.
vi.mock("@/common/root-route/shell-component", () => ({
  ShellComponent: ({ children }: { children: React.ReactNode }) => (
    <html>
      <head />
      <body>{children}</body>
    </html>
  ),
}));
vi.mock("@tanstack/react-devtools", () => ({ TanStackDevtools: () => null }));
vi.mock("@tanstack/react-router-devtools", () => ({
  TanStackRouterDevtoolsPanel: () => null,
}));
vi.mock("@/i18n/detect-language", () => ({ detectLanguage: () => "en" }));

type Page =
  | "overview"
  | "settings"
  | "files"
  | "journal"
  | "balance-sheet"
  | "income-statement"
  | "trial-balance";

/**
 * Controls the server still renders enabled although they act only once
 * hydrated, each owned by the open item that gates it. When that item lands
 * it deletes its entries here: an entry that no longer matches an enabled
 * control fails the last test. Never add an entry to land a new ungated
 * control; gate it. A control that genuinely works without JavaScript gets a
 * rule, with its reason, in `operableBeforeHydration` instead.
 */
const STILL_OPEN: {
  /** "shell" is the ledger header and sidebar, on every page. */
  page: Page | "shell";
  /** `role "accessible name"`, as the failure messages print it. */
  control: string | RegExp;
  item: string;
}[] = [
  // Ledger header and sidebar.
  {
    page: "shell",
    control: 'combobox "books — switch ledger"',
    item: "w5/1438",
  },
  { page: "shell", control: 'button "Search accounts..."', item: "w5/1438" },
  { page: "shell", control: 'button "Reports"', item: "w5/1438" },
  // Both the sidebar's Import group and the header's Import menu.
  { page: "shell", control: 'button "Import"', item: "w5/1438" },
  { page: "shell", control: 'button "Advanced"', item: "w5/1438" },
  // One toggle: the Files pages rest the sidebar as its rail, so there it
  // reads Expand.
  {
    page: "shell",
    control: /^button "(Collapse|Expand) sidebar"$/,
    item: "w5/1438",
  },
  { page: "shell", control: 'button "Help and support"', item: "w5/1438" },
  { page: "shell", control: 'button "User menu"', item: "w5/1438" },
  // Overview.
  { page: "overview", control: 'button "Customize"', item: "w5/1437" },
  { page: "overview", control: 'button "Previous"', item: "w5/1437" },
  { page: "overview", control: 'button "Next"', item: "w5/1437" },
  {
    page: "overview",
    control: 'textbox "Ask me anything about this ledger..."',
    item: "w5/1437",
  },
  { page: "overview", control: /^button "Open entry /, item: "w5/1437" },
  {
    page: "overview",
    control: /^button "Show \d+ postings? for /,
    item: "w5/1437",
  },
  // Ledger Settings.
  { page: "settings", control: 'textbox "Ledger Name"', item: "w5/1437" },
  { page: "settings", control: 'textbox "Description"', item: "w5/1437" },
  { page: "settings", control: 'switch "Private Ledger"', item: "w5/1437" },
  { page: "settings", control: 'button "Delete Ledger"', item: "w5/1437" },
  { page: "settings", control: 'tab "Beancount Options"', item: "w5/1437" },
  { page: "settings", control: 'tab "Fava Options"', item: "w5/1437" },
  // Files toolbar.
  { page: "files", control: 'button "Create File"', item: "w5/1439" },
  { page: "files", control: 'button "Upload Files"', item: "w5/1439" },
  { page: "files", control: 'button "Version History"', item: "w5/1439" },
  { page: "files", control: 'button "Git Clone"', item: "w5/1439" },
];

/** Each page, and one control proving its body was served, not an error. */
const PAGES: { page: Page; path: string; shows: string }[] = [
  // A month with one on either side, so both month arrows are live.
  { page: "overview", path: "?month=2026-10", shows: 'button "Next"' },
  { page: "settings", path: "/settings", shows: 'tab "Fava Options"' },
  // A sub-folder, not the ledger's root.
  {
    page: "files",
    path: "/files/tree/main/imports",
    shows: 'button "Git Clone"',
  },
  { page: "journal", path: "/journal", shows: 'button "Filters"' },
  {
    page: "balance-sheet",
    path: "/balance-sheet",
    shows: 'button "Toggle children of Assets"',
  },
  {
    page: "income-statement",
    path: "/income-statement",
    shows: 'button "Toggle children of Income"',
  },
  {
    page: "trial-balance",
    path: "/trial-balance",
    shows: 'button "Toggle children of Assets"',
  },
];

/** Who is reading decides which controls the server draws. */
const VIEWERS = {
  "owner, private ledger": { signedIn: true, public: false },
  "owner, public ledger": { signedIn: true, public: true },
  "signed-out visitor, public ledger": { signedIn: false, public: true },
} as const;
type Viewer = keyof typeof VIEWERS;

const CONTROL_SELECTOR = [
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "[contenteditable=true]",
  "[aria-haspopup]",
  "[aria-expanded]",
  ...[
    "button",
    "checkbox",
    "combobox",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "radio",
    "slider",
    "spinbutton",
    "switch",
    "tab",
    "textbox",
  ].map((role) => `[role=${role}]`),
].join(", ");

/**
 * Whether a reader can operate this control in the server HTML. A real link
 * works without JavaScript; a disabled control honestly refuses; a read-only
 * field cannot be typed into; an `aria-hidden`, `inert` or `hidden` subtree
 * holds nothing to reach (Radix keeps its native form mirrors there).
 */
function operableBeforeHydration(element: Element): boolean {
  if (element.closest("a[href]")) return false;
  if (element.closest('[aria-hidden="true"], [inert], [hidden]')) return false;
  if (element.matches(":disabled") || element.closest("fieldset[disabled]"))
    return false;
  if (element.getAttribute("aria-disabled") === "true") return false;
  if (element.matches("input[readonly], textarea[readonly]")) return false;
  return true;
}

function roleOf(element: Element): string {
  const role = element.getAttribute("role");
  if (role) return role;
  if (element.tagName === "INPUT") {
    const type = element.getAttribute("type") ?? "text";
    if (type === "checkbox" || type === "radio") return type;
    if (type === "range") return "slider";
    if (["button", "submit", "reset", "image"].includes(type)) return "button";
    return "textbox";
  }
  if (element.tagName === "TEXTAREA") return "textbox";
  if (element.tagName === "SELECT") return "combobox";
  return element.tagName.toLowerCase();
}

const clean = (value: string | null | undefined) =>
  (value ?? "").replace(/\s+/g, " ").trim();

/** The accessible name, as far as these pages need it computed. */
function nameOf(element: Element): string {
  const document = element.ownerDocument;
  const labelledBy = element.getAttribute("aria-labelledby");
  if (labelledBy) {
    return clean(
      labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent)
        .join(" "),
    );
  }
  const label = element.getAttribute("aria-label");
  if (label) return clean(label);
  if (element.matches("input, select, textarea")) {
    const labelElement =
      (element.id &&
        Array.from(document.querySelectorAll("label[for]")).find(
          (each) => each.getAttribute("for") === element.id,
        )) ||
      element.closest("label");
    return clean(
      labelElement?.textContent ||
        element.getAttribute("title") ||
        element.getAttribute("placeholder"),
    );
  }
  return clean(element.textContent || element.getAttribute("title"));
}

const ORIGIN = "https://beancount.io";
const LEDGER = "/ledger/alice/books";

const tree = (
  account: string,
  balance: Record<string, string>,
  children: unknown[] = [],
) => ({
  account,
  balance,
  balanceChildren: balance,
  hasTxns: true,
  children,
  cost: null,
  costChildren: null,
});
// Four other commodities, so the statements offer "+1 more" on Assets.
const assets = tree(
  "Assets",
  { USD: "1200", EUR: "1", GBP: "2", JPY: "3", CHF: "4" },
  [tree("Assets:Bank", { USD: "1000" }), tree("Assets:Cash", { USD: "200" })],
);
const liabilities = tree("Liabilities", { USD: "-300" }, [
  tree("Liabilities:Card", { USD: "-300" }),
]);
const equity = tree("Equity", { USD: "-500" }, [
  tree("Equity:Opening", { USD: "-500" }),
]);
const income = tree("Income", { USD: "-2000" }, [
  tree("Income:Salary", { USD: "-2000" }),
]);
const expenses = tree("Expenses", { USD: "1600" }, [
  tree("Expenses:Food", { USD: "600" }),
  tree("Expenses:Rent", { USD: "1000" }),
]);
const series = (balance: string) =>
  ["2026-09-30", "2026-10-31", "2026-11-30"].map((date) => ({
    date,
    balance: { USD: balance },
  }));
const flows = (balance: string) =>
  series(balance).map((point) => ({ ...point, accountBalances: {} }));
const posting = (account: string, number: string) => ({
  account,
  units: { number, currency: "USD" },
  cost: null,
  price: null,
  flag: null,
  meta: {},
});
const transaction = (hash: string, date: string) => ({
  entry_hash: hash,
  directive_type: "Transaction",
  date,
  flag: "*",
  payee: "Grocer",
  narration: "Weekly shop",
  postings: [
    posting("Expenses:Food", "42.00"),
    posting("Assets:Bank", "-42.00"),
  ],
  tags: [],
  links: [],
  meta: { filename: "main.bean", lineno: 10 },
});
const file = (name: string, type: "file" | "dir", content: string | null) => ({
  name,
  path: name,
  sha: `sha-${name}`,
  size: content?.length ?? 0,
  type,
  encoding: content === null ? null : "base64",
  content,
  lastCommitSha: "commit-1",
  lastAuthorDate: "2026-11-30T00:00:00Z",
  lastCommitterDate: "2026-11-30T00:00:00Z",
});

/** What the API answers each read the pages' loaders send. */
function fixture(
  operation: string,
  viewer: (typeof VIEWERS)[Viewer],
): Record<string, unknown> | undefined {
  switch (operation) {
    case "GetCurrentUser":
      return {
        userProfile: viewer.signedIn
          ? {
              id: "user-alice",
              username: "alice",
              email: "alice@example.test",
              firstName: "Alice",
              lastName: "Example",
              locale: "en",
              defaultCurrency: "USD",
              emailReportStatus: "disabled",
              tier: "free",
              hasEverSubscribed: false,
              limits: {
                ledgersUsed: 1,
                ledgersMax: 3,
                collaboratorsPerLedgerMax: 3,
                maxDirectives: 10000,
              },
            }
          : null,
      };
    case "GetLedger":
      return {
        getLedger: {
          id: "alice/books",
          name: "books",
          fullName: "alice/books",
          httpUrl: "https://beancount.io/git/alice/books.git",
          sshUrl: "git@beancount.io:alice/books.git",
          private: !viewer.public,
          empty: false,
          size: 1024,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-11-30T00:00:00Z",
          description: "Household books",
          isStarred: false,
          permissions: {
            admin: viewer.signedIn,
            pull: true,
            push: viewer.signedIn,
          },
          options: {
            title: "Books",
            nameAssets: "Assets",
            nameEquity: "Equity",
            nameExpenses: "Expenses",
            nameIncome: "Income",
            nameLiabilities: "Liabilities",
            accountCurrentConversions: "Conversions:Current",
            accountCurrentEarnings: "Earnings:Current",
            renderCommas: true,
            operatingCurrency: ["USD"],
          },
          favaOptions: {
            accountJournalIncludeChildren: true,
            autoReload: false,
            collapsePattern: [],
            conversionCurrencies: [],
            currencyColumn: 61,
            defaultPage: "income_statement/",
            fiscalYearEnd: { month: 12, day: 31 },
            indent: 2,
            invertIncomeLiabilitiesEquity: false,
            language: null,
            locale: null,
            showAccountsWithZeroBalance: true,
            showAccountsWithZeroTransactions: true,
            showClosedAccounts: false,
            sidebarShowQueries: 5,
            unrealized: "Unrealized",
            upcomingEvents: 7,
            uptodateIndicatorGreyLookbackDays: 60,
            useExternalEditor: false,
          },
          bcioOptions: {
            defaultFile: "main.bean",
            transactionFile: null,
            accountFile: null,
            priceFile: null,
            balanceFile: null,
            noteFile: null,
            padFile: null,
          },
        },
      };
    case "GetLedgerFile":
      // "# Books\n\nHousehold books.\n"
      return {
        getLedgerFile: file(
          "README.md",
          "file",
          "IyBCb29rcwoKSG91c2Vob2xkIGJvb2tzLgo=",
        ),
      };
    case "GetLedgerOverview":
      return {
        getLedgerOverview: {
          netWorthData: series("900"),
          assetsData: series("1200"),
          assetsHierarchyData: assets,
          liabilitiesData: series("-300"),
          liabilitiesHierarchyData: liabilities,
          incomeIntervalData: flows("-1000"),
          incomeHierarchyData: income,
          incomeData: series("-1000"),
          expensesIntervalData: flows("800"),
          expensesHierarchyData: expenses,
          expensesData: series("800"),
        },
      };
    case "GetLedgerOverviewValuation":
      return {
        market: {
          netWorthData: series("900"),
          assetsHierarchyData: assets,
          liabilitiesHierarchyData: liabilities,
        },
        held: { netWorthData: series("900") },
        getLedgerCommodities: [],
        getLedgerManagedPrices: [],
      };
    case "GetLedgerJournal":
      return {
        getLedgerJournal: {
          total: 2,
          is_empty: false,
          data: [
            transaction("entry-1", "2026-11-28"),
            transaction("entry-2", "2026-11-21"),
          ],
        },
      };
    case "GetLedgerDirContent":
      return {
        getLedgerDirContent: [
          file("main.bean", "file", null),
          file("imports", "dir", null),
        ],
      };
    case "GetLedgerStatementAccounts":
      return {
        getLedgerAccountDirectives: [
          "Assets:Bank",
          "Assets:Cash",
          "Liabilities:Card",
          "Equity:Opening",
          "Income:Salary",
          "Expenses:Food",
          "Expenses:Rent",
        ].map((account) => ({ account, closedAt: null })),
      };
    case "GetLedgerBalanceSheet":
      return {
        getLedgerBalanceSheet: {
          assetsHierarchyData: assets,
          equityHierarchyData: equity,
          liabilitiesHierarchyData: liabilities,
          netWorthData: series("900"),
          assetsData: series("1200"),
          liabilitiesData: series("-300"),
          equityData: series("-500"),
        },
      };
    case "GetLedgerIncomeStatement":
      return {
        getLedgerIncomeStatement: {
          incomeData: flows("-1000"),
          expensesData: flows("800"),
          netProfitData: series("200"),
          expensesHierarchyData: expenses,
          incomeHierarchyData: income,
        },
      };
    case "GetLedgerTrialBalance":
      return {
        getLedgerTrialBalance: {
          incomeHierarchyData: income,
          liabilitiesHierarchyData: liabilities,
          equityHierarchyData: equity,
          expensesHierarchyData: expenses,
          assetsHierarchyData: assets,
          valuationAdjustment: null,
          roundingResidual: null,
        },
      };
    default:
      return undefined;
  }
}

type Control = { signature: string; operable: boolean; html: string };

async function serve(viewer: Viewer, path: string) {
  const unanswered: string[] = [];
  const client = new ApolloClient({
    ssrMode: true,
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          const data = fixture(operationName ?? "", VIEWERS[viewer]);
          if (data) observer.next({ data });
          else {
            unanswered.push(operationName ?? "(anonymous)");
            observer.next({ errors: [{ message: "No fixture" }] });
          }
          observer.complete();
        }),
    ),
  });
  const localization = createLocalization();
  const router = createRouter({
    routeTree,
    context: { client, localization },
    isServer: true,
    Wrap: ({ children }) => (
      <LocalizationProvider localization={localization}>
        <ApolloProvider client={client}>{children}</ApolloProvider>
      </LocalizationProvider>
    ),
  });
  try {
    const response = await createRequestHandler({
      request: new Request(new URL(`${LEDGER}${path}`, ORIGIN)),
      createRouter: () => router,
    })(defaultRenderHandler);
    const { document } = new JSDOM(await response.text()).window;
    const controls: Control[] = Array.from(
      document.body.querySelectorAll(CONTROL_SELECTOR),
      (element) => ({
        signature: `${roleOf(element)} "${nameOf(element)}"`,
        operable: operableBeforeHydration(element),
        html: element.outerHTML
          .replace(/ class="[^"]*"/g, "")
          .replace(/<svg\b.*?<\/svg>/gs, "<svg/>")
          .slice(0, 240),
      }),
    );
    return { status: response.status, controls, unanswered };
  } finally {
    client.stop();
  }
}

// Each page is served once per viewer and shared by the tests below.
const served = new Map<string, ReturnType<typeof serve>>();
function serveOnce(viewer: Viewer, path: string) {
  const key = `${viewer} ${path}`;
  if (!served.has(key)) served.set(key, serve(viewer, path));
  return served.get(key)!;
}

const matches = (
  entry: (typeof STILL_OPEN)[number],
  page: Page,
  { signature }: Control,
) =>
  (entry.page === "shell" || entry.page === page) &&
  (typeof entry.control === "string"
    ? entry.control === signature
    : entry.control.test(signature));

const viewers = Object.keys(VIEWERS) as Viewer[];

describe.each(PAGES)(
  "the $page page before hydration",
  ({ page, path, shows }) => {
    it.each(viewers)(
      "offers no enabled control that waits for hydration (%s)",
      async (viewer) => {
        const { status, controls, unanswered } = await serveOnce(viewer, path);
        // The page and the ledger shell were served, not an error view.
        expect(status).toBe(200);
        expect(unanswered).toEqual([]);
        const signatures = controls.map(({ signature }) => signature);
        expect(signatures).toContainEqual(
          expect.stringMatching(/^button "(Collapse|Expand) sidebar"$/),
        );
        expect(signatures).toContain(shows);

        const ungated = controls
          .filter(({ operable }) => operable)
          .filter(
            (control) =>
              !STILL_OPEN.some((entry) => matches(entry, page, control)),
          )
          .map(({ signature, html }) => `${signature}: ${html}`);
        expect(
          ungated,
          "enabled in the server HTML but inert until hydration; gate each with useHydrated() or make it a real link",
        ).toEqual([]);
      },
    );
  },
);

describe("the STILL_OPEN allowlist", () => {
  it("names only controls that are still enabled before hydration", async () => {
    const seen = new Set<(typeof STILL_OPEN)[number]>();
    for (const viewer of viewers) {
      for (const { page, path } of PAGES) {
        const { controls } = await serveOnce(viewer, path);
        for (const control of controls.filter(({ operable }) => operable)) {
          for (const entry of STILL_OPEN) {
            if (matches(entry, page, control)) seen.add(entry);
          }
        }
      }
    }
    const stale = STILL_OPEN.filter((entry) => !seen.has(entry)).map(
      ({ page, control, item }) => `${item} (${page}): ${String(control)}`,
    );
    expect(
      stale,
      "gated or gone; the item that fixed them deletes these entries",
    ).toEqual([]);
  });
});
