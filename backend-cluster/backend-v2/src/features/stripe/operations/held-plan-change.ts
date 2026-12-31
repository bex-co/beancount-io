import type Stripe from "stripe";
import { logger } from "@/shared/logger";
import type { PlanConfig } from "../service/stripe";
import { expandedLatestInvoice } from "../service/subscription-plan";
import { awaitsApproval } from "./plan-change-apply";
import { planMove, type PlanMove } from "./plan-change-schedule";

const heldLogger = logger.child({ module: "held-plan-change" });

/** A change Stripe applies once the customer's bank approves its payment. */
export interface HeldChangeView extends PlanMove {
  /** When Stripe voids the invoice and drops the change. */
  expiresAt: Date;
  /** What the bank is asked to approve, in minor units. */
  amountDue: number;
  currency: string;
  /**
   * Stripe's page to approve the payment. Whoever has it can open it, so it
   * goes to the account's owner only: never log or cache it.
   */
  hostedInvoiceUrl: string | null;
}

/**
 * The plan change waiting for the customer's bank, or null: what `changePlan`
 * answered with REQUIRES_ACTION, for as long as that is still true.
 *
 * Stripe keeps an unpaid change as the subscription's `pending_update` and its
 * invoice `open` for up to 23 hours. Paid, the invoice is `paid` and the
 * change applied; expired, the invoice is `void` and the change dropped. A
 * declined payment changes neither, so only the payment itself tells it from
 * one the bank still waits on. That takes a request, made only while a change
 * is held. (docs.stripe.com/billing/subscriptions/pending-updates)
 *
 * The latest invoice must be expanded. Never throws: a payment Stripe cannot
 * show leaves the change out rather than failing the whole view.
 */
export async function heldChange(
  stripe: Stripe,
  subscription: Stripe.Subscription,
  plans: readonly PlanConfig[],
  now = new Date(),
): Promise<HeldChangeView | null> {
  const held = subscription.pending_update;
  if (!held || subscription.status === "canceled") return null;
  const expiresAt = new Date(held.expires_at * 1000);
  if (expiresAt <= now) return null;
  const invoice = expandedLatestInvoice(subscription);
  if (
    !invoice?.id ||
    invoice.status !== "open" ||
    invoice.billing_reason !== "subscription_update"
  ) {
    return null;
  }
  const move = planMove(
    subscription,
    (held.subscription_items ?? []).map((item) => item.price),
    plans,
  );
  if (!move) return null;

  try {
    const payments = await stripe.invoicePayments.list({
      invoice: invoice.id,
      expand: ["data.payment.payment_intent"],
    });
    const waiting = payments.data.some(({ payment }) => {
      const intent = payment.payment_intent;
      return !!intent && typeof intent !== "string" && awaitsApproval(intent);
    });
    if (!waiting) return null;
  } catch (error) {
    heldLogger.warn("Could not read a held plan change's payment", {
      subscriptionId: subscription.id,
      errorType: error instanceof Error ? error.name : typeof error,
    });
    return null;
  }
  return {
    ...move,
    expiresAt,
    amountDue: invoice.amount_due,
    currency: invoice.currency,
    hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
  };
}
