import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import Cookies from "js-cookie";
import { RelatedLinks } from "@/common/components/related-links";
import { Route as LedgerRoute } from "@/routes/ledger.$ledgerOwner.$ledgerName";
import { Route as AccountRoute } from "@/routes/ledger.$ledgerOwner.$ledgerName.account.$accountName";
import { Route as BalanceSheetRoute } from "@/routes/ledger.$ledgerOwner.$ledgerName.balance-sheet";
import { Route as IncomeStatementRoute } from "@/routes/ledger.$ledgerOwner.$ledgerName.income-statement";
import {
  HierarchyList,
  type HierarchyListNode,
} from "../balance-sheet/hierarchy-list";
import { reportConversionCookieKey } from "../lib/report-conversion";

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerOwner: "alice",
    ledgerName: "books",
    ledgerData: { options: { renderCommas: true } },
  }),
}));
vi.mock("@/common/hooks/use-account-report-eligibility", () => ({
  useAccountReportEligibility: () => () => true,
}));

const ledgerId = "alice/books";
const cookieKey = reportConversionCookieKey(ledgerId);
const ledgerPath = `/ledger/${ledgerId}`;
const accountName = "Assets:Bank";
const balances = { USD: "56.74" };
const row: HierarchyListNode = {
  __typename: "SerializableTreeNode",
  account: accountName,
  balance: balances,
  balanceChildren: balances,
  children: [],
  cost: null,
  costChildren: null,
  hasTxns: true,
};

afterEach(() => {
  cleanup();
  Cookies.remove(cookieKey);
});

async function openSharedReport(conversion: string) {
  Cookies.set(cookieKey, "units");
  const root = createRootRoute({ component: Outlet });
  const ledger = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName",
    validateSearch: LedgerRoute.options.validateSearch,
    search: LedgerRoute.options.search,
    component: Outlet,
  });
  const balance = createRoute({
    getParentRoute: () => ledger,
    path: "/balance-sheet",
    validateSearch: BalanceSheetRoute.options.validateSearch,
    search: BalanceSheetRoute.options.search,
    component: () => (
      <>
        <HierarchyList data={[row]} />
        <RelatedLinks
          links={[
            { label: "Income Statement", to: ledgerPath + "/income-statement" },
            { label: "Journal", to: ledgerPath + "/journal" },
          ]}
        />
      </>
    ),
  });
  const account = createRoute({
    getParentRoute: () => ledger,
    path: "/account/$accountName",
    validateSearch: AccountRoute.options.validateSearch,
    search: AccountRoute.options.search,
    component: () => <h1>Account report</h1>,
  });
  const income = createRoute({
    getParentRoute: () => ledger,
    path: "/income-statement",
    validateSearch: IncomeStatementRoute.options.validateSearch,
    search: IncomeStatementRoute.options.search,
    component: () => <h1>Income statement report</h1>,
  });
  const journal = createRoute({
    getParentRoute: () => ledger,
    path: "/journal",
    component: () => <h1>Journal</h1>,
  });
  const router = createRouter({
    routeTree: root.addChildren([
      ledger.addChildren([balance, account, income, journal]),
    ]),
    history: createMemoryHistory({
      initialEntries: [
        `${ledgerPath}/balance-sheet?time=2016&conversion=${conversion}`,
      ],
    }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
  return router;
}

it.each([
  {
    link: accountName,
    destination: "/account/Assets%3ABank",
    heading: "Account report",
    conversion: "at_value",
  },
  {
    link: "Income Statement",
    destination: "/income-statement",
    heading: "Income statement report",
    conversion: "at_value",
  },
  {
    link: accountName,
    destination: "/account/Assets%3ABank",
    heading: "Account report",
    conversion: "USD",
  },
])(
  "carries the linked $conversion to $link without saving it",
  async ({ link, destination, heading, conversion }) => {
    const router = await openSharedReport(conversion);
    const anchor = await screen.findByRole("link", { name: link, exact: true });
    const href = new URL(anchor.getAttribute("href")!, "https://example.test");
    expect(href.pathname).toBe(ledgerPath + destination);
    expect(href.searchParams.get("conversion")).toBe(conversion);
    expect(href.searchParams.get("time")).toBe("2016");
    await userEvent.click(anchor);
    await screen.findByRole("heading", { name: heading, exact: true });
    expect(router.state.location.search).toMatchObject({
      time: 2016,
      conversion,
    });
    expect(Cookies.get(cookieKey)).toBe("units");
  },
);

it("leaves the conversion out of a Journal link", async () => {
  const router = await openSharedReport("at_value");
  await userEvent.click(
    await screen.findByRole("link", { name: "Journal", exact: true }),
  );
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ time: 2016 }),
  );
  expect(Cookies.get(cookieKey)).toBe("units");
});
