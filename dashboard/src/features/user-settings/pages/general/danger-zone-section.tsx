import { useState } from "react";
import { useMutation, useQuery } from "@apollo/client/react";
import { useHydrated } from "@tanstack/react-router";
import { AlertTriangle, Trash2 } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import { Button } from "@/common/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/common/components/ui/dialog";
import {
  BillingSource,
  DeleteAccountDocument,
  GetBillingStatusDocument,
  GetCurrentUserDocument,
  type DeleteAccountMutation,
  type GetBillingStatusQuery,
  type GetCurrentUserQuery,
} from "@/graphql/definitions";
import { Input } from "@/common/components/ui/input";
import { toast } from "sonner";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { forgetSignedInUser } from "@/common/lib/auth/forget-signed-in-user";
import { redirectToLogin } from "@/common/lib/auth/redirect-to-login";
import { ReportErrorState } from "@/common/components/state-components";

type PlanBilling = GetBillingStatusQuery["subscriptionStatus"]["billing"];

/**
 * Whether an App Store subscription keeps billing after the account is gone
 * (ADR 001 D10). Deletion cancels Stripe and Google Play renewals itself, but
 * only the subscriber can cancel Apple's. A renewal in billing retry still
 * counts: the server reports it as `willRenew`.
 */
function appStoreKeepsBilling(billing: PlanBilling | undefined) {
  return (
    billing?.source === BillingSource.AppStore &&
    billing.store?.provider === BillingSource.AppStore &&
    billing.store.willRenew
  );
}

/**
 * Danger zone section component
 * Handles destructive actions like account deletion
 */
export function DangerZoneSection() {
  const { t } = useTranslations();
  const hydrated = useHydrated();
  const formatError = useErrorMessage();
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [confirmUsername, setConfirmUsername] = useState("");

  const { data: userData } = useQuery<GetCurrentUserQuery>(
    GetCurrentUserDocument,
    { fetchPolicy: "cache-first" },
  );
  const username = userData?.userProfile?.username ?? "";

  // Read fresh each time the dialog opens, and confirm only once it has
  // answered: a failed read must not skip the App Store warning.
  const billingRead = useQuery(GetBillingStatusDocument, {
    skip: !isDeleteDialogOpen,
    fetchPolicy: "network-only",
  });
  const billingRetry = useQueryRetry(billingRead.error, billingRead.refetch);
  const billing = billingRead.data?.subscriptionStatus.billing;
  const billingChecked = !!billing && !billingRetry.failure;

  const [deleteAccount, { loading: isDeleting, data: deletion }] =
    useMutation<DeleteAccountMutation>(DeleteAccountDocument, {
      onCompleted: () => {
        forgetSignedInUser();
        setIsDeleteDialogOpen(false);
        setConfirmUsername("");
        toast.success(t("userSettings.accountDeleted"));
        // Leave the toast up long enough to read. The new document drops the
        // Apollo cache; clearing it here would refetch this page's queries
        // without a session, and their refusal would leave at once.
        setTimeout(redirectToLogin, 2000);
      },
      onError: (error) => {
        toast.error(formatError(error));
      },
    });

  const deleted = deletion?.deleteAccount === true;

  const handleDeleteAccount = async () => {
    try {
      await deleteAccount();
    } catch (error) {
      // Error is handled by onError callback
      console.error("Delete account error:", error);
    }
  };

  return (
    <Card className="border-destructive/50 bg-destructive/5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-destructive">
          <AlertTriangle className="h-5 w-5" />
          <h1>{t("userSettings.dangerZone")}</h1>
        </CardTitle>
        <CardDescription>
          {t("userSettings.irreversibleActions")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Delete Account */}
        <div className="flex items-start flex-col lg:flex-row justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-medium">
              {t("userSettings.deleteAccount")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t("userSettings.deleteAccountWarning")}
            </p>
          </div>
          <Dialog
            open={isDeleteDialogOpen}
            onOpenChange={(open) => {
              setIsDeleteDialogOpen(open);
              if (!open) setConfirmUsername("");
            }}
          >
            <DialogTrigger asChild>
              <Button
                variant="destructive"
                size="sm"
                className="shrink-0"
                disabled={!hydrated || deleted}
              >
                <Trash2 className="h-4 w-4 mr-2" />
                {t("userSettings.deleteAccount")}
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[500px]">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-destructive" />
                  {t("userSettings.deleteAccountQuestion")}
                </DialogTitle>
                <DialogDescription>
                  {t("userSettings.deleteAccountDialogDescription")}
                </DialogDescription>
              </DialogHeader>
              <div className="py-4">
                <div className="p-4 bg-destructive/5 rounded-lg border border-destructive/20">
                  <h4 className="font-semibold text-sm mb-3">
                    {t("userSettings.followingWillBeDeleted")}
                  </h4>
                  <ul className="text-sm text-muted-foreground space-y-1.5 ml-4">
                    <li className="list-disc">
                      {t("userSettings.allLedgersAndTransactions")}
                    </li>
                    <li className="list-disc">
                      {t("userSettings.allDocumentsAndAttachments")}
                    </li>
                    <li className="list-disc">
                      {t("userSettings.allTransactionsAndRecords")}
                    </li>
                    <li className="list-disc">
                      {t("userSettings.allPreferencesAndSettings")}
                    </li>
                  </ul>
                </div>
                {billingRetry.failure ? (
                  <ReportErrorState
                    framed={false}
                    headingLevel={3}
                    error={billingRetry.failure}
                    onRetry={billingRetry.retry}
                    retrying={billingRetry.retrying}
                  />
                ) : (
                  appStoreKeepsBilling(billing) && (
                    <div
                      role="alert"
                      className="mt-4 p-4 rounded-lg border border-destructive/20 bg-destructive/5 space-y-1.5"
                    >
                      <h4 className="font-semibold text-sm">
                        {t("userSettings.deleteAccountAppStoreTitle")}
                      </h4>
                      <p className="text-sm text-muted-foreground">
                        {t("userSettings.deleteAccountAppStoreMessage")}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {t("userSettings.appStoreManagePath")}
                      </p>
                    </div>
                  )
                )}
                <div className="mt-4 space-y-2">
                  <p className="text-sm text-muted-foreground">
                    {t("userSettings.deleteAccountConfirmMessage", {
                      username,
                    })}
                  </p>
                  <Input
                    value={confirmUsername}
                    onChange={(e) => setConfirmUsername(e.target.value)}
                    placeholder={t(
                      "userSettings.deleteAccountConfirmPlaceholder",
                    )}
                    disabled={isDeleting}
                  />
                </div>
              </div>
              <DialogFooter className="gap-2">
                <Button
                  variant="outline"
                  onClick={() => setIsDeleteDialogOpen(false)}
                  disabled={isDeleting}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  variant="destructive"
                  onClick={handleDeleteAccount}
                  disabled={
                    isDeleting ||
                    deleted ||
                    !billingChecked ||
                    confirmUsername !== username
                  }
                >
                  {isDeleting ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-current mr-2" />
                      {t("page.dashboard.deleting")}
                    </>
                  ) : (
                    <>
                      <Trash2 className="h-4 w-4 mr-2" />
                      {t("userSettings.yesDeleteMyAccount")}
                    </>
                  )}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </CardContent>
    </Card>
  );
}
