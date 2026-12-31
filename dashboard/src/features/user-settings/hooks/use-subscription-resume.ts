import { useState } from "react";
import { useMutation } from "@apollo/client/react";
import {
  ResumeSubscriptionDocument,
  type ResumeSubscriptionMutation,
} from "@/graphql/definitions";
import { useBillingAction } from "./use-billing-action";

export const useSubscriptionResume = (reread: () => Promise<unknown>) => {
  const [showResumeDialog, setShowResumeDialog] = useState(false);
  const [selectedResumeSubscription, setSelectedResumeSubscription] = useState<{
    id: string;
    clientId: string;
    renewalDate: string;
  } | null>(null);

  const [resumeSubscription] = useMutation<ResumeSubscriptionMutation>(
    ResumeSubscriptionDocument,
  );
  const { loading, run } = useBillingAction(reread);

  const handleResumeClick = (
    subscriptionId: string,
    clientId: string,
    renewalDate: string,
  ) => {
    setSelectedResumeSubscription({
      id: subscriptionId,
      clientId,
      renewalDate,
    });
    setShowResumeDialog(true);
  };

  /** Returns whether the pending cancellation was withdrawn. */
  const handleResumeConfirm = async (): Promise<boolean> => {
    if (!selectedResumeSubscription) return false;
    const { id, clientId } = selectedResumeSubscription;
    const resumed = await run(
      async () => {
        const response = await resumeSubscription({
          variables: { subscriptionId: id, clientId },
        });
        return response.data?.resumeSubscription;
      },
      {
        done: "userSettings.subscriptionResumedSuccess",
        failed: "userSettings.failedToResumeSubscription",
      },
    );
    setShowResumeDialog(false);
    setSelectedResumeSubscription(null);
    return resumed;
  };

  return {
    loading,
    showResumeDialog,
    setShowResumeDialog,
    selectedResumeSubscription,
    handleResumeClick,
    handleResumeConfirm,
  };
};
