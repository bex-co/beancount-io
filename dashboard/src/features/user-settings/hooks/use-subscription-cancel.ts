import { useState } from "react";
import { useMutation } from "@apollo/client/react";
import {
  type CancellationReason,
  CancelSubscriptionDocument,
  type CancelSubscriptionMutation,
  type CancelSubscriptionMutationVariables,
} from "@/graphql/definitions";
import { useBillingAction } from "./use-billing-action";

/** The subscription the cancel sheet is about: its id and when it ends. */
export interface CancelTarget {
  id: string;
  clientId: string;
  /** ISO period end, formatted by the sheet. */
  endsAt: string | null;
}

export const useSubscriptionCancel = (reread: () => Promise<unknown>) => {
  const [cancelTarget, setCancelTarget] = useState<CancelTarget | null>(null);
  const [cancelSubscription] = useMutation<
    CancelSubscriptionMutation,
    CancelSubscriptionMutationVariables
  >(CancelSubscriptionDocument);
  const { loading, run } = useBillingAction(reread);

  /** Returns whether the subscription is now set to end. */
  const handleCancelConfirm = async (
    reason?: CancellationReason | null,
  ): Promise<boolean> => {
    if (!cancelTarget) return false;
    const cancelled = await run(
      async () => {
        const response = await cancelSubscription({
          variables: {
            subscriptionId: cancelTarget.id,
            clientId: cancelTarget.clientId,
            reason: reason ?? null,
          },
        });
        return response.data?.cancelSubscription;
      },
      {
        done: "userSettings.subscriptionCanceledSuccess",
        failed: "userSettings.failedToCancelSubscription",
      },
    );
    setCancelTarget(null);
    return cancelled;
  };

  return {
    loading,
    cancelTarget,
    openCancelSheet: setCancelTarget,
    closeCancelSheet: () => setCancelTarget(null),
    handleCancelConfirm,
  };
};
