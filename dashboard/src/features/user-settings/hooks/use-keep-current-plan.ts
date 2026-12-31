import { stripePlanConfig } from "../pages/general/stripe-config";
import { useBillingAction } from "./use-billing-action";
import { useCancelScheduledPlanChange } from "./use-plan-change";

/** Undo a scheduled plan change from the Scheduled panel. */
export const useKeepCurrentPlan = (reread: () => Promise<unknown>) => {
  const [cancelScheduled] = useCancelScheduledPlanChange();
  const { loading, run } = useBillingAction(reread);

  /** Returns whether the scheduled change was undone. */
  const keepCurrent = () =>
    run(
      async () => {
        const response = await cancelScheduled({
          variables: { clientId: stripePlanConfig.clientId },
        });
        return response.data?.cancelScheduledPlanChange;
      },
      {
        done: "userSettings.scheduledKept",
        failed: "userSettings.scheduledKeepFailed",
      },
    );

  return { keepCurrent, loading };
};
