import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { ApolloProvider } from "@apollo/client/react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import type { ComponentType } from "react";
import { describe, expect, it, vi } from "vitest";
import { ReportErrorState } from "@/common/components/state-components";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import { ledgerFilterSearchSchema } from "@/common/lib/ledger-search-params";
import { LedgerSearchParamsProvider } from "@/common/providers/ledger-search-params-provider";
import {
  JournalErrorState,
  PageErrorState,
} from "@/features/journal/components/journal-states";
import LedgerEventsPage from "@/features/ledger-data/events";
import { StatisticsErrorState } from "@/features/ledger-data/statistics/statistics-section";
import en from "@/i18n/locales/en";

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "Example" }),
}));

const timeRefusal = {
  message: "Failed to parse date: 2016-13",
  extensions: { code: "BAD_USER_INPUT" },
};
const reversedTime = "2016-12 - 2016-01";
const reversedTimeRefusal = {
  message: `Failed to parse date: ${reversedTime} — the range ends before it begins. Put the earlier period first, such as 2016-01 - 2016-12`,
  extensions: { code: "BAD_USER_INPUT" },
};
const invalidFilter = new CombinedGraphQLErrors({ errors: [timeRefusal] });

type ErrorProps = { error: Error; onRetry: () => void };

function JournalFailure({ error, onRetry }: ErrorProps) {
  return (
    <JournalErrorState
      error={error}
      onRetry={onRetry}
      message={en[getErrorMessageKey(error)]}
    />
  );
}

function AccountFailure({ error, onRetry }: ErrorProps) {
  return (
    <PageErrorState
      error={error}
      onRetry={onRetry}
      subtitle={en[getErrorMessageKey(error)]}
    />
  );
}

function StatisticsFailure({ error, onRetry }: ErrorProps) {
  return (
    <StatisticsErrorState
      error={error}
      onRetry={onRetry}
      retrying={false}
      description="Statistics"
      message={en[getErrorMessageKey(error)]}
    />
  );
}

async function renderEventsRoute(Component: ComponentType, time = "2016-13") {
  const root = createRootRoute({ component: Outlet });
  const ledger = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName",
    validateSearch: (search) => ledgerFilterSearchSchema.parse(search),
    component: () => (
      <LedgerSearchParamsProvider>
        <Outlet />
      </LedgerSearchParamsProvider>
    ),
  });
  const events = createRoute({
    getParentRoute: () => ledger,
    path: "/events",
    validateSearch: (search) => ({
      view: typeof search.view === "string" ? search.view : undefined,
    }),
    component: Component,
  });
  const router = createRouter({
    routeTree: root.addChildren([ledger.addChildren([events])]),
    history: createMemoryHistory({
      initialEntries: [
        `/ledger/open_ledger/example/events?time=${encodeURIComponent(time)}&account=Assets%3ACash&filter=tag%3Atest&view=timeline`,
      ],
    }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
  return { router, user: userEvent.setup() };
}

const surfaces: Array<[string, ComponentType<ErrorProps>]> = [
  ["report", ReportErrorState],
  ["journal", JournalFailure],
  ["account report", AccountFailure],
  ["Statistics", StatisticsFailure],
];

describe.each(surfaces)("%s read recovery", (_name, Failure) => {
  it("clears a refused Time filter and preserves the other search state", async () => {
    const onRetry = vi.fn();
    const { router, user } = await renderEventsRoute(() => (
      <Failure error={invalidFilter} onRetry={onRetry} />
    ));
    const clear = await screen.findByRole("button", { name: "Clear all" });
    expect(
      screen.getAllByText(en["common.errors.invalidTimeFilter"])[0],
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
    await user.click(clear);
    await waitFor(() =>
      expect(router.state.location.searchStr).toBe("?view=timeline"),
    );
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("retries a transport failure without clearing anything", async () => {
    const onRetry = vi.fn();
    const { router, user } = await renderEventsRoute(() => (
      <Failure error={new TypeError("Failed to fetch")} onRetry={onRetry} />
    ));
    const original = router.state.location.searchStr;
    await user.click(await screen.findByRole("button", { name: "Try Again" }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(router.state.location.searchStr).toBe(original);
    expect(screen.queryByRole("button", { name: "Clear all" })).toBeNull();
  });
});

it.each([
  {
    time: "2016-13",
    refusal: timeRefusal,
    message: en["common.errors.invalidTimeFilter"],
  },
  {
    time: reversedTime,
    refusal: reversedTimeRefusal,
    message: en["common.errors.reversedTimeFilter"],
  },
])(
  "reads Events again with the cleared scope after the ledger refused $time",
  async ({ time, refusal, message }) => {
    const reads: Array<Record<string, unknown>> = [];
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink(
        (operation) =>
          new Observable((observer) => {
            reads.push(operation.variables);
            if (operation.variables.time === time) {
              observer.next({ errors: [refusal] });
            } else {
              observer.next({
                data: {
                  getLedgerEvents: [
                    {
                      __typename: "Event",
                      date: "2016-01-03",
                      type: "location",
                      description: "Stockholm",
                    },
                  ],
                },
              });
            }
            observer.complete();
          }),
      ),
    });
    try {
      const { router, user } = await renderEventsRoute(
        () => (
          <ApolloProvider client={client}>
            <LedgerEventsPage />
          </ApolloProvider>
        ),
        time,
      );
      expect(await screen.findByText(message)).toBeVisible();
      const clear = await screen.findByRole("button", { name: "Clear all" });
      expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
      await user.click(clear);
      expect(
        await screen.findByRole("cell", { name: "Stockholm" }),
      ).toBeVisible();
      expect(reads).toEqual([
        {
          ledgerId: "open_ledger/example",
          time,
          filter: "tag:test",
          account: "Assets:Cash",
        },
        { ledgerId: "open_ledger/example", time: "", filter: "", account: "" },
      ]);
      expect(router.state.location.searchStr).toBe("?view=timeline");
    } finally {
      client.stop();
    }
  },
);

it.each(["Time", "Filters"])(
  "returns focus to %s after Clear all removes the refusal",
  async (targetLabel) => {
    const { router, user } = await renderEventsRoute(() => (
      <>
        {targetLabel === "Time" ? (
          <div data-ledger-filters-inline>
            <input role="combobox" aria-label="Time" />
          </div>
        ) : (
          <button data-ledger-filters-trigger>Filters</button>
        )}
        <ReportErrorState error={invalidFilter} onRetry={vi.fn()} />
      </>
    ));
    const target = screen.getByRole(
      targetLabel === "Time" ? "combobox" : "button",
      {
        name: targetLabel,
      },
    );
    vi.spyOn(target, "getClientRects").mockReturnValue([
      new DOMRect(0, 0, 10, 10),
    ] as unknown as DOMRectList);
    screen.getByRole("button", { name: "Clear all" }).focus();

    await user.keyboard("{Enter}");

    await waitFor(() =>
      expect(router.state.location.searchStr).toBe("?view=timeline"),
    );
    expect(target).toHaveFocus();
  },
);
