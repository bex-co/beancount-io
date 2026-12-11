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
import { FIRST_LEDGER_PAGE } from "@/common/hooks/use-all-ledgers";
import { ListLedgersDocument } from "@/graphql/definitions";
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

const commitSha = "a".repeat(40);
const accountPages: {
  page: string;
  path: string;
  shows: string[];
  emptyCatalog?: boolean;
}[] = [
  {
    page: "dashboard",
    path: "/ledger",
    shows: ['button "Create Ledger"', 'link "Go to dashboard"'],
  },
  {
    page: "dashboard with an empty ledger list",
    path: "/ledger",
    shows: ['button "Create Ledger"'],
    emptyCatalog: true,
  },
  {
    page: "personal access tokens",
    path: "/settings/api-keys",
    shows: ['button "New token"'],
  },
  {
    page: "account danger zone",
    path: "/settings/danger-zone",
    shows: ['button "Delete Account"'],
  },
  {
    page: "own profile",
    path: "/ledger/alice",
    shows: [
      'button "Copy link"',
      'button "Show more ledgers"',
      'button "Show all activity"',
    ],
  },
  {
    page: "another reader's profile",
    path: "/ledger/bob",
    shows: ['button "Follow"', 'button "Show all activity"'],
  },
  {
    page: "commit detail",
    path: `/ledger/alice/books/commit/${commitSha}`,
    shows: ['button "Version History"', `button "Copy ${commitSha}"`],
  },
  {
    page: "upload files",
    path: "/ledger/alice/books/files/upload/main/imports?dirPath=",
    shows: ['textbox "Upload comment (optional)"', 'link "Cancel"'],
  },
  {
    page: "create file",
    path: "/ledger/alice/books/files/new/main/imports",
    shows: ['link "Cancel"'],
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
  "a[href]",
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
  if (element.matches("a[href]")) return "link";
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

const commitAuthor = {
  name: "Alice Example",
  email: "alice@example.test",
  date: "2026-11-30T00:00:00Z",
};

/** The profile's thirteen ledgers, for its profile read and its paged read. */
const profileLedgers = (username: string) =>
  Array.from({ length: 13 }, (_, index) => ({
    name: `books-${index}`,
    fullName: `${username}/books-${index}`,
    description: null,
    isPrivate: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: commitAuthor.date,
  }));
const commit = {
  sha: commitSha,
  shortSha: commitSha.slice(0, 7),
  message: "Record the November books",
  author: commitAuthor,
};

/** What the API answers each read the pages' loaders send. */
function fixture(
  operation: string,
  viewer: (typeof VIEWERS)[Viewer],
  variables: Record<string, unknown>,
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
    case "GetFeed":
    case "GetChangelog":
      return { getFeed: { items: [], total: 0, hasMore: false } };
    case "ListLedgers":
      return {
        listLedgers: [
          {
            id: "alice/books",
            name: "books",
            fullName: "alice/books",
            httpUrl: "https://beancount.io/git/alice/books.git",
            sshUrl: "git@beancount.io:alice/books.git",
            private: true,
            empty: false,
            size: 1024,
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: commitAuthor.date,
            description: "Household books",
            permissions: { admin: true, pull: true, push: true },
          },
        ],
      };
    case "GetUserProfile": {
      const username = String(variables.username);
      return {
        getUserProfile: {
          profile: {
            username,
            fullName: username === "alice" ? "Alice Example" : "Bob Example",
            avatarUrl: null,
            bio: null,
            location: null,
            website: null,
            followersCount: 2,
            followingCount: 0,
            starredReposCount: 0,
            created: "2026-01-01T00:00:00Z",
          },
          isFollowing: false,
          activities: Array.from({ length: 6 }, (_, index) => ({
            id: `activity-${index}`,
            type: "commit",
            content: `Activity ${index}`,
            createdAt: commitAuthor.date,
            repoName: "books",
            repoFullName: `${username}/books`,
          })),
          repositories: profileLedgers(username),
        },
      };
    }
    case "GetUserRepositories": {
      const ledgers = profileLedgers(String(variables.username));
      return {
        getUserRepositories: {
          total: ledgers.length,
          repositories: ledgers.slice(0, Number(variables.limit)),
        },
      };
    }
    case "ListCommits":
      return { listCommits: [commit] };
    case "GetCommitDetails":
      return {
        getCommitDetails: {
          ...commit,
          committer: commitAuthor,
          files: [],
          stats: { additions: 0, deletions: 0, total: 0 },
          diff: "",
          parents: [],
        },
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
            receiptStorage: null,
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
          unrootedAccounts: null,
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
          unrootedAccounts: null,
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
          otherHierarchyData: null,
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

async function serve(viewer: Viewer, path: string, emptyCatalog = false) {
  const unanswered: string[] = [];
  const client = new ApolloClient({
    ssrMode: true,
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName, variables }) =>
        new Observable((observer) => {
          const data = fixture(operationName ?? "", VIEWERS[viewer], variables);
          if (data) observer.next({ data });
          else {
            unanswered.push(operationName ?? "(anonymous)");
            observer.next({ errors: [{ message: "No fixture" }] });
          }
          observer.complete();
        }),
    ),
  });
  if (emptyCatalog) {
    client.writeQuery({
      query: ListLedgersDocument,
      variables: FIRST_LEDGER_PAGE,
      data: { listLedgers: [] },
    });
  }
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
      request: new Request(new URL(path, ORIGIN)),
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
    return {
      status: response.status,
      location: response.headers.get("location"),
      controls,
      unanswered,
    };
  } finally {
    client.stop();
  }
}

const viewers = Object.keys(VIEWERS) as Viewer[];

describe.each(PAGES)("the $page page before hydration", ({ path, shows }) => {
  it.each(viewers)(
    "offers no enabled control that waits for hydration (%s)",
    async (viewer) => {
      const { status, controls, unanswered } = await serve(
        viewer,
        `${LEDGER}${path}`,
      );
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
        .map(({ signature, html }) => `${signature}: ${html}`);
      expect(
        ungated,
        "enabled in the server HTML but inert until hydration; gate each with useHydrated() or make it a real link",
      ).toEqual([]);
    },
  );
});

describe.each(accountPages)(
  "the $page page before hydration",
  ({ path, shows, emptyCatalog }) => {
    it("serves the page controls without offering an enabled client-only action", async () => {
      const { status, location, controls, unanswered } = await serve(
        "owner, private ledger",
        path,
        emptyCatalog,
      );
      expect(status, location ?? path).toBe(200);
      expect(unanswered).toEqual([]);
      const signatures = controls.map(({ signature }) => signature);
      for (const control of shows) expect.soft(signatures).toContain(control);
      if (emptyCatalog) {
        expect(
          controls.some(({ html }) =>
            html.includes('data-testid="empty-state-create-ledger-btn"'),
          ),
        ).toBe(true);
      }
      expect(
        controls
          .filter(({ operable }) => operable)
          .map(({ signature, html }) => `${signature}: ${html}`),
      ).toEqual([]);
    });
  },
);
