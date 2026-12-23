import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphQLError, type OperationDefinitionNode } from "graphql";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { LedgerSearchParamsContext } from "@/common/providers/ledger-search-params-provider";
import en from "@/i18n/locales/en";
import CommoditiesPage from "../index";

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ ledgerOwner: "demo", ledgerName: "books" }),
  Link: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "Demo Books" }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

/** Commodities' failed price-history read retries itself alone (w4/m50). */
describe("Commodities read failure", () => {
  it.each([
    ["network", en["common.errors.network"]],
    ["internal", "Failed to Load Commodities"],
  ])(
    "retries a %s read in place, without refreshing managed feeds",
    async (kind, message) => {
      const user = userEvent.setup();
      const operations: string[] = [];
      let commodityReads = 0;
      const held: ((ok: boolean) => void)[] = [];
      const client = new ApolloClient({
        cache: new InMemoryCache(),
        link: new ApolloLink(
          (operation) =>
            new Observable((observer) => {
              const operationKind = operation.query.definitions.find(
                (d): d is OperationDefinitionNode =>
                  d.kind === "OperationDefinition",
              )!.operation;
              operations.push(`${operationKind}:${operation.operationName}`);
              if (operation.operationName !== "GetLedgerCommodities") {
                observer.next({ data: { getLedgerManagedPrices: [] } });
                observer.complete();
                return;
              }
              commodityReads += 1;
              const settle = (ok: boolean) => {
                if (!ok && kind === "network") {
                  observer.error(new TypeError("Failed to fetch"));
                  return;
                }
                observer.next(
                  ok
                    ? { data: { getLedgerCommodities: [] } }
                    : {
                        errors: [
                          new GraphQLError("Synthetic internal error", {
                            extensions: { code: "INTERNAL_SERVER_ERROR" },
                          }),
                        ],
                      },
                );
                observer.complete();
              };
              if (commodityReads === 1) settle(false);
              else held.push(settle);
            }),
        ),
      });
      render(
        <ApolloProvider client={client}>
          <CommoditiesPage />
        </ApolloProvider>,
      );

      await screen.findByText(message);
      const retry = screen.getByRole("button", { name: "Try Again" });
      retry.focus();
      await user.keyboard("{Enter}");
      await waitFor(() => expect(commodityReads).toBe(2));
      expect(retry).toBeDisabled();
      expect(screen.getByText(message)).toBeVisible();
      // The browser drops focus from the control it disabled; jsdom keeps it.
      const away = document.createElement("button");
      document.body.appendChild(away);
      away.focus();
      away.remove();

      held.shift()!(false);
      await waitFor(() => expect(retry).toHaveFocus());

      await user.keyboard("{Enter}");
      await waitFor(() => expect(commodityReads).toBe(3));
      held.shift()!(true);
      // The retried read renders its own result, which replaces Try Again.
      expect(await screen.findByText("No Price History Found")).toBeVisible();
      expect(operations.filter((o) => o.startsWith("mutation"))).toEqual([]);
    },
  );

  it.each([
    {
      time: "2016-13",
      reason: "month must be in 1..12",
      message: en["common.errors.invalidTimeFilter"],
    },
    {
      time: "2017 - 2016",
      reason:
        "the range ends before it begins. Put the earlier period first, such as 2016-01 - 2016-12",
      message: en["common.errors.reversedTimeFilter"],
    },
  ])(
    "shows the Time refusal for $time and lets the reader clear it",
    async ({ time, reason, message }) => {
      const setSearchParams = vi.fn();
      const client = new ApolloClient({
        cache: new InMemoryCache(),
        link: new ApolloLink(
          (operation) =>
            new Observable((observer) => {
              observer.next(
                operation.operationName === "GetLedgerCommodities"
                  ? {
                      errors: [
                        new GraphQLError(
                          `Failed to parse date: ${time} — ${reason}`,
                          {
                            extensions: { code: "BAD_USER_INPUT" },
                          },
                        ),
                      ],
                    }
                  : { data: { getLedgerManagedPrices: [] } },
              );
              observer.complete();
            }),
        ),
      });
      render(
        <ApolloProvider client={client}>
          <LedgerSearchParamsContext.Provider
            value={{
              searchParams: { time, account: "", filter: "" },
              setSearchParams,
            }}
          >
            <CommoditiesPage />
          </LedgerSearchParamsContext.Provider>
        </ApolloProvider>,
      );

      expect(await screen.findByText(message)).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Try Again" }),
      ).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Clear all" }));
      expect(setSearchParams).toHaveBeenCalledWith({
        time: "",
        account: "",
        filter: "",
      });
    },
  );
});
