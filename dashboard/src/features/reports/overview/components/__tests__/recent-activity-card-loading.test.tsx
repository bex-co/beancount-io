import { InMemoryCache } from "@apollo/client";
import { MockedProvider } from "@apollo/client/testing/react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  GetLedgerJournalDocument,
  type GetLedgerJournalQuery,
} from "@/graphql/definitions";
import { recentTransactionsVariables } from "../../lib/recent-transactions";
import { RecentActivityCard } from "../recent-activity-card";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => (
    <a href="#">{children}</a>
  ),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: { options: { renderCommas: true } } }),
}));

const scope = {
  ledgerId: "alice/books",
  time: "2018",
  account: "",
  filter: "",
  today: "2026-11-27",
};
const request = {
  query: GetLedgerJournalDocument,
  variables: recentTransactionsVariables(scope),
};
const emptyMessage = "No recent transactions match the current filters.";
const card = (
  <RecentActivityCard
    {...scope}
    loadedToday={scope.today}
    ledgerOwner="alice"
    ledgerName="books"
    primaryCurrency="USD"
    incomeRoot="Income"
    expensesRoot="Expenses"
    canWrite={false}
  />
);

function renderWhileRefreshing(
  rows?: GetLedgerJournalQuery["getLedgerJournal"]["data"],
) {
  const cache = new InMemoryCache();
  if (rows !== undefined) {
    cache.writeQuery({
      ...request,
      data: {
        getLedgerJournal: {
          __typename: "JournalResponse",
          total: rows.length,
          is_empty: rows.length === 0,
          data: rows,
        },
      },
    });
  }

  return render(
    <MockedProvider cache={cache} mocks={[{ request, delay: Infinity }]}>
      {card}
    </MockedProvider>,
  );
}

describe("RecentActivityCard while the journal read is pending", () => {
  it("shows the cached empty result during a refresh", () => {
    const { container } = renderWhileRefreshing([]);

    expect(screen.getByText(emptyMessage)).toBeVisible();
    expect(container.querySelector(".animate-pulse")).toBeNull();
  });

  it("shows loading placeholders before the first answer", () => {
    const { container } = renderWhileRefreshing();

    expect(container.querySelectorAll(".animate-pulse")).toHaveLength(5);
    expect(screen.queryByText(emptyMessage)).not.toBeInTheDocument();
  });

  it("shows cached transactions during a refresh", () => {
    const { container } = renderWhileRefreshing([
      {
        entry_hash: "cafe",
        date: "2018-02-03",
        directive_type: "Transaction",
        flag: "*",
        payee: "Cafe",
        postings: [],
        tags: [],
        links: [],
      },
    ]);

    expect(
      screen.getByRole("table", { name: "Recent activity" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Open entry .*Cafe/ }),
    ).toBeVisible();
    expect(container.querySelector(".animate-pulse")).toBeNull();
  });

  it("retries failed recent activity in its own card", async () => {
    const result = vi.fn(() => ({
      data: {
        getLedgerJournal: {
          __typename: "JournalResponse",
          total: 0,
          is_empty: true,
          data: [],
        },
      },
    }));
    render(
      <MockedProvider
        mocks={[
          { request, error: new TypeError("Failed to fetch") },
          { request, delay: 100, result },
        ]}
      >
        {card}
      </MockedProvider>,
    );

    const retry = await screen.findByRole("button", { name: "Try Again" });
    expect(screen.getByText(/Connection problem/)).toBeVisible();
    await userEvent.click(retry);
    expect(retry).toBeDisabled();
    expect(await screen.findByText(emptyMessage)).toBeVisible();
    expect(result).toHaveBeenCalledTimes(1);
  });
});
