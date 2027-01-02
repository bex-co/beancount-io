/**
 * On Billing, the page's own read fills the banner, so a paying account does
 * not have Stripe asked for its subscriptions twice (w31-routine/705).
 */
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useSubscriptionStatus } from "@/features/user-settings/hooks/use-subscription-status";
import { mockActiveSubscriptionData } from "@/features/user-settings/pages/general/__tests__/subscription-test-utils";
import { FailedRenewalBanner } from "../failed-renewal-banner";

vi.mock("@/common/hooks/use-root-context", () => ({
  useRootContext: () => ({ userProfile: { tier: "PREMIUM" } }),
}));
vi.mock("@/common/hooks/use-hides-billing", () => ({
  useHidesBilling: () => false,
}));

it("shows a failed renewal that Billing has read, without a read of its own", async () => {
  const data = structuredClone(mockActiveSubscriptionData);
  Object.assign(data.subscriptionStatus.subscriptions[0], {
    status: "past_due",
    nextPaymentAttempt: "2027-06-15T12:00:00Z",
  });
  const asked: (string | undefined)[] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          asked.push(operationName);
          observer.next({ data });
          observer.complete();
        }),
    ),
  });
  function BillingWithBanner() {
    useSubscriptionStatus();
    return <FailedRenewalBanner onBilling />;
  }
  window.sessionStorage.clear();
  render(
    <ApolloProvider client={client}>
      <RouterProvider
        router={createRouter({
          history: createMemoryHistory({ initialEntries: ["/"] }),
          routeTree: createRootRoute({ component: BillingWithBanner }),
        })}
      />
    </ApolloProvider>,
  );

  expect(await screen.findByRole("status")).toHaveTextContent(
    "We couldn't charge visa •••• 4242 for Premium. Update it by Jun 15, 2027",
  );
  expect(asked).toEqual(["GetBillingPlan"]);
  client.stop();
});
