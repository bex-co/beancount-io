/**
 * The code behind "Update payment method" loads only once a renewal is past due
 * (w31-routine/761). When it cannot be had, the banner still says what failed,
 * and its button leads to the Billing page.
 */
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { isLocallyHandledChunkError } from "@/common/lib/errors/chunk-load-error";
import { loadLazyComponents } from "@/common/lib/lazy-component";
import { FailedRenewalBanner } from "../failed-renewal-banner";

vi.mock("../update-card-button", () => {
  throw new TypeError("Failed to fetch dynamically imported module");
});
vi.mock("@/common/hooks/use-root-context", () => ({
  useRootContext: () => ({ userProfile: { tier: "PREMIUM" } }),
}));
vi.mock("@/common/hooks/use-hides-billing", () => ({
  useHidesBilling: () => false,
}));
vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({
    data: {
      subscriptionStatus: {
        subscriptions: [
          {
            status: "past_due",
            clientId: "beancount-web-prod",
            nextPaymentAttempt: "2026-10-24T12:00:00Z",
            paymentMethod: { brand: "visa", last4: "4242" },
          },
        ],
      },
    },
  }),
}));

it("still tells a past-due reader, and leads to Billing, without that code", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  window.sessionStorage.clear();
  render(
    <RouterProvider
      router={createRouter({
        history: createMemoryHistory({ initialEntries: ["/"] }),
        routeTree: createRootRoute({ component: FailedRenewalBanner }),
      })}
    />,
  );

  expect(
    await screen.findByRole("link", { name: "Update payment method" }),
  ).toHaveAttribute("href", "/settings/billing");
  expect(screen.getByRole("status")).toHaveTextContent(
    "We couldn't charge visa •••• 4242 for Premium. Update it by Oct 24, 2026",
  );

  fireEvent.click(screen.getByRole("button", { name: "Dismiss for now" }));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("does not have the page reloaded for it", async () => {
  // A chunk that nothing claims reloads the page (root-component.tsx).
  const failed = (await loadLazyComponents()).filter(
    (load) => load.status === "rejected",
  );
  expect(failed).toHaveLength(1);
  expect(isLocallyHandledChunkError(failed[0].reason)).toBe(true);
});
