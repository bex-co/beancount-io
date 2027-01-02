import { useCallback } from "react";
import { useLazyQuery, useMutation } from "@apollo/client/react";
import {
  CancelScheduledPlanChangeDocument,
  type CancelScheduledPlanChangeMutation,
  type CancelScheduledPlanChangeMutationVariables,
  ChangePlanDocument,
  GetAiCfoUsageDocument,
  GetBillingPlanDocument,
  GetCurrentUserDocument,
  PreviewPlanChangeDocument,
  type ChangePlanMutation,
  type ChangePlanMutationVariables,
  type GetCurrentUserQuery,
  type PreviewPlanChangeQuery,
  type PreviewPlanChangeQueryVariables,
} from "@/graphql/definitions";

/**
 * Ask the server what a plan change would do. Always a fresh read: the
 * amount is priced by Stripe at this moment, and its proration time is what
 * `useChangePlan` must confirm with.
 */
export const usePreviewPlanChange = () =>
  useLazyQuery<PreviewPlanChangeQuery, PreviewPlanChangeQueryVariables>(
    PreviewPlanChangeDocument,
    { fetchPolicy: "network-only" },
  );

/**
 * What a plan change moves. The AI allowance lives in its own query. Billing's
 * read also updates the failed-renewal banner, which reads less of the same.
 */
const PLAN_QUERIES = [
  GetCurrentUserDocument,
  GetBillingPlanDocument,
  GetAiCfoUsageDocument,
];

/**
 * Apply a change. On success the new tier is written into the cached profile
 * at once. The plan and status are then read again, so limits and the Billing
 * tab reflect it without a reload.
 *
 * The answer does not wait for that read, and a failed read is not a failed
 * change: the page reports it (w31-routine/704). The mutation's own
 * `refetchQueries` would not tell the page. The plan is read after a failure
 * too, since perhaps only the answer was lost. `refetchPlan` does the same
 * read for a change that lands later, once the bank approves its payment.
 */
export function useChangePlan() {
  const [sendChange, mutation] = useMutation<
    ChangePlanMutation,
    ChangePlanMutationVariables
  >(ChangePlanDocument, {
    update(cache, { data }) {
      const result = data?.changePlan;
      if (result?.status !== "ACTIVE" || !result.newTier) return;
      const existing = cache.readQuery<GetCurrentUserQuery>({
        query: GetCurrentUserDocument,
      });
      if (!existing?.userProfile) return;
      cache.writeQuery<GetCurrentUserQuery>({
        query: GetCurrentUserDocument,
        data: {
          userProfile: { ...existing.userProfile, tier: result.newTier },
        },
      });
    },
  });
  const { client } = mutation;
  const refetchPlan = useCallback(async () => {
    try {
      await client.refetchQueries({ include: PLAN_QUERIES });
    } catch {
      // Billing keeps what it shows and says that it is old.
    }
  }, [client]);
  const changePlan = async (options: {
    variables: ChangePlanMutationVariables;
  }) => {
    try {
      return await sendChange(options);
    } finally {
      void refetchPlan();
    }
  };
  return [changePlan, { ...mutation, refetchPlan }] as const;
}

/** Undo a scheduled plan change: the current plan continues. */
export const useCancelScheduledPlanChange = () =>
  useMutation<
    CancelScheduledPlanChangeMutation,
    CancelScheduledPlanChangeMutationVariables
  >(CancelScheduledPlanChangeDocument);
