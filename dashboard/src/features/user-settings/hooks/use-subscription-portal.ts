// The banner on every ledger page opens the portal too, away from this
// feature's pages and the English they bring.
import "../english";
import { useMutation } from "@apollo/client/react";
import {
  CreateStripePortalSessionDocument,
  type CreateStripePortalSessionMutation,
} from "@/graphql/definitions";
import { useTranslations } from "@/common/hooks/use-translations";
import { useStripeRedirect } from "./use-stripe-redirect";

export const useSubscriptionPortal = () => {
  const { t } = useTranslations();
  const { redirect, stay } = useStripeRedirect();
  const [createStripePortalSession, { loading }] =
    useMutation<CreateStripePortalSessionMutation>(
      CreateStripePortalSessionDocument,
    );

  const handleManageBilling = (clientId: string) =>
    redirect({
      createSession: async () => {
        const response = await createStripePortalSession({
          variables: { clientId },
        });
        return response.data?.createStripePortalSession;
      },
      failure: t("userSettings.unableToOpenBillingPortal"),
    });

  return { handleManageBilling, loading, stay };
};
