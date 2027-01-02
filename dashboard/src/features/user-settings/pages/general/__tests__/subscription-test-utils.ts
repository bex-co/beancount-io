import { fireEvent } from "@testing-library/react";
import { vi } from "vitest";
import { BillingSource, type GetBillingPlanQuery } from "@/graphql/definitions";

export const MOCK_TIER_QUOTAS = [
  {
    tier: "FREE",
    aiCfoTokensMax: 50_000,
    maxLedgers: 1,
    maxCollaboratorsPerLedger: 1,
    maxDirectives: 1000,
    maxRepoSizeKb: 102_400,
  },
  {
    tier: "PREMIUM",
    aiCfoTokensMax: 500_000,
    maxLedgers: 5,
    maxCollaboratorsPerLedger: 5,
    maxDirectives: -1,
    maxRepoSizeKb: 1_048_576,
  },
  {
    tier: "GROWTH",
    aiCfoTokensMax: 2_000_000,
    maxLedgers: 20,
    maxCollaboratorsPerLedger: 10,
    maxDirectives: -1,
    maxRepoSizeKb: 5_242_880,
  },
  {
    tier: "ORGANIZATION",
    aiCfoTokensMax: 10_000_000,
    maxLedgers: 100,
    maxCollaboratorsPerLedger: 50,
    maxDirectives: -1,
    maxRepoSizeKb: 20_971_520,
  },
  {
    tier: "ENTERPRISE",
    aiCfoTokensMax: -1,
    maxLedgers: -1,
    maxCollaboratorsPerLedger: -1,
    maxDirectives: -1,
    maxRepoSizeKb: -1,
  },
];

export const mockActiveSubscriptionData: GetBillingPlanQuery = {
  subscriptionStatus: {
    __typename: "CustomerSubscriptionStatus",
    billing: {
      __typename: "PlanBilling",
      source: BillingSource.Stripe,
      duplicateBilling: false,
      stripeRenews: true,
      stripeStartsAt: null,
      store: null,
    },
    hasActiveSubscription: true,
    subscriptions: [
      {
        __typename: "Subscription",
        id: "sub_123",
        clientId: "test-client",
        status: "active",
        cancelAt: null,
        canceledAt: null,
        cancelAtPeriodEnd: false,
        scheduledChange: null,
        heldChange: null,
        nextPaymentAttempt: null,
        latestInvoice: null,
        nextChargeAmount: null,
        paymentMethod: {
          __typename: "PaymentMethodSummary",
          brand: "visa",
          last4: "4242",
        },
        currentPeriodStart: "2024-12-01T00:00:00Z",
        currentPeriodEnd: "2024-12-31T23:59:59Z",
        items: [
          {
            __typename: "SubscriptionItem",
            id: "si_1",
            product: {
              __typename: "SubscriptionProduct",
              id: "prod_1",
              name: "Pro Plan",
              description: null,
              images: null,
            },
            price: {
              __typename: "SubscriptionPrice",
              id: "price_1",
              amount: 2900,
              currency: "usd",
              interval: "month",
              intervalCount: null,
              trialPeriodDays: null,
            },
            quantity: 1,
          },
        ],
      },
    ],
  },
};

export const mockNoSubscriptionData: GetBillingPlanQuery = {
  subscriptionStatus: {
    __typename: "CustomerSubscriptionStatus",
    billing: {
      __typename: "PlanBilling",
      source: BillingSource.None,
      duplicateBilling: false,
      stripeRenews: false,
      stripeStartsAt: null,
      store: null,
    },
    hasActiveSubscription: false,
    subscriptions: [],
  },
};

export const mockCanceledSubscriptionData: GetBillingPlanQuery = {
  subscriptionStatus: {
    __typename: "CustomerSubscriptionStatus",
    billing: {
      __typename: "PlanBilling",
      source: BillingSource.None,
      duplicateBilling: false,
      stripeRenews: false,
      stripeStartsAt: null,
      store: null,
    },
    hasActiveSubscription: true,
    subscriptions: [
      {
        __typename: "Subscription",
        id: "sub_456",
        clientId: "test-client",
        status: "active",
        cancelAt: "2024-12-31T23:59:59Z",
        canceledAt: null,
        cancelAtPeriodEnd: true,
        scheduledChange: null,
        heldChange: null,
        nextPaymentAttempt: null,
        latestInvoice: null,
        nextChargeAmount: null,
        paymentMethod: {
          __typename: "PaymentMethodSummary",
          brand: "visa",
          last4: "4242",
        },
        currentPeriodStart: "2024-12-01T00:00:00Z",
        currentPeriodEnd: "2024-12-31T23:59:59Z",
        items: [
          {
            __typename: "SubscriptionItem",
            id: "si_1",
            product: {
              __typename: "SubscriptionProduct",
              id: "prod_1",
              name: "Pro Plan",
              description: null,
              images: null,
            },
            price: {
              __typename: "SubscriptionPrice",
              id: "price_1",
              amount: 2900,
              currency: "usd",
              interval: "month",
              intervalCount: null,
              trialPeriodDays: null,
            },
            quantity: 1,
          },
        ],
      },
    ],
  },
};

/** An account an App Store plan bills, with no Stripe subscription. */
export const mockStoreBilledData: GetBillingPlanQuery = {
  subscriptionStatus: {
    ...mockNoSubscriptionData.subscriptionStatus,
    billing: {
      __typename: "PlanBilling",
      source: BillingSource.AppStore,
      duplicateBilling: false,
      stripeRenews: false,
      stripeStartsAt: null,
      store: {
        __typename: "StoreSubscriptionSummary",
        provider: BillingSource.AppStore,
        tier: "GROWTH",
        interval: "year",
        status: "ACTIVE",
        accessEndsAt: "2026-12-01T12:00:00.000Z",
        willRenew: true,
        managementUrl: null,
        scheduledChange: null,
      },
    },
  },
};

/** The address a button opens in a new tab. Nothing is opened. */
export function pageOpenedBy(button: HTMLElement): unknown {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  fireEvent.click(button);
  const [address] = open.mock.lastCall ?? [];
  open.mockRestore();
  return address;
}
