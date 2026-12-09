import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SubscriptionSection } from "../subscription-section";
import { cyclePrice } from "../stripe-config";
import {
  MOCK_TIER_QUOTAS,
  mockActiveSubscriptionData,
} from "./subscription-test-utils";

vi.mock("@/common/hooks/use-user-limits", () => ({
  useUserLimits: () => ({ tier: "GROWTH", limits: null, isLoading: false }),
}));
vi.mock("@/common/hooks/use-ai-cfo-usage", () => ({
  useAiCfoUsage: () => ({
    aiCfoTokensUsed: 0,
    aiCfoTokensMax: 0,
    isLoading: false,
  }),
}));
vi.mock("@/common/hooks/use-all-tier-quotas", () => ({
  useAllTierQuotas: () => ({ quotas: MOCK_TIER_QUOTAS, isLoading: false }),
}));
vi.mock("@/common/hooks/use-deployment-info", () => ({
  useDeploymentInfo: () => ({ selfHost: false }),
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));

let client: ApolloClient;
afterEach(() => {
  cleanup();
  client?.stop();
});

function showBilling({
  monthly = false,
  pending = false,
}: { monthly?: boolean; pending?: boolean } = {}) {
  const user = userEvent.setup();
  const status = structuredClone(mockActiveSubscriptionData);
  const subscription = status.subscriptionStatus.subscriptions[0];
  const price = cyclePrice("growth", monthly ? "monthly" : "yearly");
  Object.assign(subscription.items[0].price, {
    id: price.priceId,
    amount: price.amount,
    interval: monthly ? "month" : "year",
  });
  subscription.cancelAtPeriodEnd = pending;

  const writes: string[] = [];
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          switch (operation.operationName) {
            case "GetSubscriptionStatus":
              observer.next({ data: structuredClone(status) });
              break;
            case "PreviewPlanChange":
              observer.next({
                errors: [{ message: "Preview unavailable in this fixture" }],
              });
              break;
            case "CancelSubscription":
              writes.push(operation.operationName);
              subscription.cancelAtPeriodEnd = true;
              observer.next({
                data: { cancelSubscription: { success: true, message: null } },
              });
              break;
            default:
              observer.error(
                new Error(
                  `Unexpected billing operation: ${operation.operationName}`,
                ),
              );
              return;
          }
          observer.complete();
        }),
    ),
  });
  render(
    <ApolloProvider client={client}>
      <SubscriptionSection />
      <button type="button">After Billing</button>
    </ApolloProvider>,
  );
  return { user, writes };
}

function planButton(tier: string, name: string) {
  return within(screen.getByTestId(`plan-card-${tier}`)).getByRole("button", {
    name,
  });
}

describe("Billing dialog focus", () => {
  it.each(["Keep Growth", "Escape", "Close"])(
    "returns focus to Cancel Subscription after %s",
    async (dismiss) => {
      const { user, writes } = showBilling();
      const opener = await screen.findByRole("button", {
        name: "Cancel Subscription",
      });
      opener.focus();
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog", {
        name: "Cancel Growth?",
      });
      if (dismiss === "Escape") await user.keyboard("{Escape}");
      else
        await user.click(
          within(dialog).getByRole("button", { name: dismiss, exact: true }),
        );

      await waitFor(() => expect(opener).toHaveFocus());
      await user.tab();
      expect(
        screen.getByRole("button", { name: "After Billing" }),
      ).toHaveFocus();
      expect(writes).toEqual([]);
    },
  );

  it.each([
    [
      "PREMIUM",
      "Downgrade",
      "Change to Premium · Yearly",
      "Escape",
      "ORGANIZATION",
      "Upgrade",
    ],
    [
      "ORGANIZATION",
      "Upgrade",
      "Change to Organization · Yearly",
      "Close",
      null,
      null,
    ],
  ])(
    "returns focus to the %s plan card when its sheet closes",
    async (tier, label, title, dismiss, nextTier, nextLabel) => {
      const { user } = showBilling();
      await screen.findByTestId(`plan-card-${tier}`);
      const opener = planButton(tier, label);
      opener.focus();
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog", { name: title });
      if (dismiss === "Escape") await user.keyboard("{Escape}");
      else
        await user.click(
          within(dialog).getByRole("button", { name: dismiss, exact: true }),
        );

      await waitFor(() => expect(opener).toHaveFocus());
      await user.tab();
      expect(
        nextTier && nextLabel
          ? planButton(nextTier, nextLabel)
          : screen.getByRole("link", { name: "Contact us" }),
      ).toHaveFocus();
    },
  );

  it.each(["billing row", "Free card"])(
    "returns from the alternative sheet to the original %s opener",
    async (surface) => {
      const { user, writes } = showBilling();
      const cancelButton = await screen.findByRole("button", {
        name: "Cancel Subscription",
      });
      const opener =
        surface === "Free card"
          ? planButton("FREE", "Downgrade")
          : cancelButton;
      await user.click(opener);
      const cancel = await screen.findByRole("dialog", {
        name: "Cancel Growth?",
      });
      await user.click(
        within(cancel).getByRole("button", { name: "Downgrade to Premium" }),
      );
      const alternative = await screen.findByRole("dialog", {
        name: "Change to Premium · Yearly",
      });
      await waitFor(() =>
        expect(alternative).toContainElement(
          document.activeElement as HTMLElement,
        ),
      );

      await user.keyboard("{Escape}");
      await waitFor(() => expect(opener).toHaveFocus());
      expect(writes).toEqual([]);
    },
  );

  it("returns focus to the Pay yearly offer", async () => {
    const { user } = showBilling({ monthly: true });
    const offer = await screen.findByTestId("pay-yearly-offer");
    const opener = within(offer).getByRole("button", {
      name: "Switch to yearly",
    });
    await user.click(opener);
    await screen.findByRole("dialog", { name: "Change to Growth · Yearly" });

    await user.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("returns focus to Resume after dismissing the confirmation", async () => {
    const { user, writes } = showBilling({ pending: true });
    const opener = await screen.findByRole("button", {
      name: "Resume Subscription",
    });
    await user.click(opener);
    const dialog = await screen.findByRole("dialog", {
      name: "Resume Subscription?",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Cancel", exact: true }),
    );

    await waitFor(() => expect(opener).toHaveFocus());
    expect(writes).toEqual([]);
  });

  it.each(["billing row", "Free card"])(
    "focuses Resume after a confirmed cancellation from the %s",
    async (surface) => {
      const { user, writes } = showBilling();
      const cancelButton = await screen.findByRole("button", {
        name: "Cancel Subscription",
      });
      const opener =
        surface === "Free card"
          ? planButton("FREE", "Downgrade")
          : cancelButton;
      await user.click(opener);
      const dialog = await screen.findByRole("dialog", {
        name: "Cancel Growth?",
      });
      await user.click(
        within(dialog).getByRole("button", { name: "Cancel Subscription" }),
      );

      const resume = await screen.findByRole("button", {
        name: "Resume Subscription",
      });
      await waitFor(() => expect(resume).toHaveFocus());
      expect(writes).toEqual(["CancelSubscription"]);
    },
  );
});
