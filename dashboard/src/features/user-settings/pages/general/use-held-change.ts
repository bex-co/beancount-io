import { useEffect, useEffectEvent, useRef } from "react";
import type { BillingSubscription } from "./subscription-state";

export type HeldChange = NonNullable<BillingSubscription["heldChange"]>;

/** Read a minute late, in case the reader's clock is a little fast. */
const EXPIRY_MARGIN_MS = 60_000;

/**
 * The plan change that waits for the customer's bank, for Billing to ask for
 * the approval once the sheet that started it is gone (w31-routine/705).
 *
 * Only the new price says that the bank approved. The server also leaves the
 * change out after it was declined or has expired, and when Stripe could not
 * show its payment.
 */
export function useHeldChange(
  subscription: BillingSubscription | undefined,
  {
    sheetOpen,
    landedPriceId,
    onApproved,
    onExpired,
  }: {
    /** The sheet asks for the approval while it is open, and announces it. */
    sheetOpen: boolean;
    /** The price the sheet saw take effect, which a read may not show yet. */
    landedPriceId: string | null;
    onApproved: (priceId: string) => void;
    onExpired: () => void;
  },
): HeldChange | null {
  const priceId = subscription?.items[0]?.price?.id;
  const change = subscription?.heldChange;
  const held =
    change &&
    !sheetOpen &&
    change.priceId !== priceId &&
    change.priceId !== landedPriceId
      ? change
      : null;
  const heldPriceId = held?.priceId ?? null;
  const expiresAt = held?.expiresAt;

  const waitedFor = useRef<string | null>(null);
  const approved = useEffectEvent(onApproved);
  useEffect(() => {
    const waited = waitedFor.current;
    waitedFor.current = heldPriceId;
    if (waited && waited === priceId) approved(waited);
  }, [heldPriceId, priceId]);

  const expired = useEffectEvent(onExpired);
  useEffect(() => {
    if (!expiresAt) return;
    const timer = setTimeout(
      () => expired(),
      new Date(expiresAt).getTime() - Date.now() + EXPIRY_MARGIN_MS,
    );
    return () => clearTimeout(timer);
  }, [expiresAt]);

  return held;
}
