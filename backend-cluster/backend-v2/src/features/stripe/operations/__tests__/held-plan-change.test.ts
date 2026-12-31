jest.mock("@/shared/logger", () => {
  const logger = { warn: jest.fn(), error: jest.fn(), child: jest.fn() };
  logger.child.mockReturnValue(logger);
  return { logger };
});

import type Stripe from "stripe";
import { logger } from "@/shared/logger";
import { BILLING_CLIENT_ID, SUBSCRIPTION_CONFIG } from "../../service/stripe";
import { heldChange } from "../held-plan-change";

const PLANS = SUBSCRIPTION_CONFIG[BILLING_CLIENT_ID].plans;
const PREMIUM_MONTHLY = "price_1RrSOGEqsEqs2tLVFnyB34qG";
const GROWTH_YEARLY = "price_1SyPdbEqsEqs2tLV7PJyWZed";
const NOW = new Date("2026-12-31T12:00:00Z");
const NOW_SECONDS = NOW.getTime() / 1000;
const EXPIRES_AT = NOW_SECONDS + 23 * 3600;
const PAGE = "https://invoice.stripe.test/i/in_change";

const PENDING_UPDATE = {
  expires_at: EXPIRES_AT,
  subscription_items: [{ id: "si_1", price: { id: GROWTH_YEARLY } }],
};
const INVOICE = {
  id: "in_change",
  status: "open",
  billing_reason: "subscription_update",
  amount_due: 8480,
  amount_paid: 0,
  currency: "usd",
  hosted_invoice_url: PAGE,
};

/** A Premium subscription, changing to Growth yearly unless told otherwise. */
function subscription(
  overrides: Record<string, unknown> = {},
): Stripe.Subscription {
  return {
    id: "sub_1",
    status: "active",
    items: { data: [{ id: "si_1", price: { id: PREMIUM_MONTHLY } }] },
    pending_update: PENDING_UPDATE,
    latest_invoice: INVOICE,
    ...overrides,
  } as unknown as Stripe.Subscription;
}

/** Stripe, answering with the payment behind the change's invoice. */
function stripeWith(intent: unknown) {
  const list = jest.fn(async () => ({
    data: [{ payment: { type: "payment_intent", payment_intent: intent } }],
  }));
  return { list, stripe: { invoicePayments: { list } } as unknown as Stripe };
}

describe("heldChange", () => {
  it.each(["requires_action", "requires_confirmation"])(
    "reports a change whose payment waits for the bank (%s)",
    async (status) => {
      const { list, stripe } = stripeWith({ status });

      await expect(
        heldChange(stripe, subscription(), PLANS, NOW),
      ).resolves.toEqual({
        priceId: GROWTH_YEARLY,
        tier: "GROWTH",
        interval: "year",
        expiresAt: new Date(EXPIRES_AT * 1000),
        amountDue: 8480,
        currency: "usd",
        hostedInvoiceUrl: PAGE,
      });
      expect(list).toHaveBeenCalledTimes(1);
      expect(list).toHaveBeenCalledWith({
        invoice: "in_change",
        expand: ["data.payment.payment_intent"],
      });
    },
  );

  // Stripe keeps the change and its open invoice after a decline, so only the
  // payment tells it from one that still waits.
  it.each([
    [
      "declined",
      {
        status: "requires_payment_method",
        last_payment_error: { code: "card_declined" },
      },
    ],
    ["approved and being processed", { status: "processing" }],
    ["paid a moment ago", { status: "succeeded" }],
    ["not shown by Stripe", "pi_unexpanded"],
  ])("reports nothing for a payment %s", async (_label, intent) => {
    await expect(
      heldChange(stripeWith(intent).stripe, subscription(), PLANS, NOW),
    ).resolves.toBeNull();
  });

  it.each([
    ["no change", { pending_update: null }],
    [
      "an approved change, now the subscription's price",
      {
        pending_update: null,
        items: { data: [{ id: "si_1", price: { id: GROWTH_YEARLY } }] },
        latest_invoice: { ...INVOICE, status: "paid" },
      },
    ],
    [
      "a paid change that Stripe has yet to apply",
      { latest_invoice: { ...INVOICE, status: "paid" } },
    ],
    [
      "an expired change, dropped with its invoice",
      {
        pending_update: null,
        latest_invoice: { ...INVOICE, status: "void" },
      },
    ],
    [
      "a change past its expiry that Stripe has yet to drop",
      { pending_update: { ...PENDING_UPDATE, expires_at: NOW_SECONDS } },
    ],
    ["a voided invoice", { latest_invoice: { ...INVOICE, status: "void" } }],
    [
      "a latest invoice that is not the change's",
      { latest_invoice: { ...INVOICE, billing_reason: "manual" } },
    ],
    ["an invoice that was not expanded", { latest_invoice: "in_change" }],
    [
      "a held update that keeps the price",
      {
        pending_update: {
          ...PENDING_UPDATE,
          subscription_items: [{ id: "si_1", price: { id: PREMIUM_MONTHLY } }],
        },
      },
    ],
    ["a canceled subscription", { status: "canceled" }],
  ])("reports nothing for %s, asking Stripe nothing", async (_label, state) => {
    const { list, stripe } = stripeWith({ status: "requires_action" });

    await expect(
      heldChange(stripe, subscription(state), PLANS, NOW),
    ).resolves.toBeNull();
    expect(list).not.toHaveBeenCalled();
  });

  it("leaves the change out when Stripe cannot show its payment, and logs no link", async () => {
    const list = jest.fn(async () => {
      throw new Error(`Stripe unavailable: ${PAGE}`);
    });

    await expect(
      heldChange(
        { invoicePayments: { list } } as unknown as Stripe,
        subscription(),
        PLANS,
        NOW,
      ),
    ).resolves.toBeNull();
    const { calls } = jest.mocked(logger.warn).mock;
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls)).not.toContain(PAGE);
  });
});
