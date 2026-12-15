import "../../english";
import { useRef } from "react";
import { useHydrated } from "@tanstack/react-router";
import { useQuery } from "@apollo/client/react";
import { AlertCircle, KeyRound, Loader2, Plus } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/common/components/ui/alert";
import { Button } from "@/common/components/ui/button";
import { Card, CardContent } from "@/common/components/ui/card";
import { PageSEO } from "@/common/components/seo/page-seo";
import { useTranslations } from "@/common/hooks/use-translations";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { ApiKeysDocument, GetCurrentUserDocument } from "@/graphql/definitions";
import { ApiKeyCard } from "./api-key-card";
import { ApiKeyCreateDialog } from "./api-key-create-dialog";
import { ApiKeyUpgradeLink } from "./api-key-upgrade-link";

export default function ApiKeysSettingsPage() {
  const { t } = useTranslations();
  const hydrated = useHydrated();
  const newButton = useRef<HTMLButtonElement>(null);
  // The root route loads the profile. Observe it here for plan changes.
  const { data: profile } = useQuery(GetCurrentUserDocument, {
    fetchPolicy: "cache-only",
  });
  const { data, previousData, loading, error, refetch } = useQuery(
    ApiKeysDocument,
    { fetchPolicy: "cache-and-network", ssr: false },
  );
  const { failure, retrying, retry } = useQueryRetry(error, refetch);
  const visibleData = data ?? previousData;
  const apiKeys = visibleData?.apiKeys ?? [];
  const hasList = Boolean(visibleData);
  const initialLoading = !hasList && !failure && loading;
  useRefreshFailedToast(hasList ? error : undefined, retry);
  const nameCounts = new Map<string, number>();
  for (const apiKey of apiKeys) {
    nameCounts.set(apiKey.name, (nameCounts.get(apiKey.name) ?? 0) + 1);
  }

  return (
    <>
      <PageSEO titleKey="userSettings.apiKeys" noIndex />
      <div className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold">
              {t("userSettings.apiKeys")}
            </h1>
            <p className="mt-1 max-w-2xl text-muted-foreground">
              {t("userSettings.apiKeysDescription")}
            </p>
          </div>
          <ApiKeyCreateDialog>
            <Button ref={newButton} disabled={!hydrated}>
              <Plus className="h-4 w-4 mr-2" />
              {t("userSettings.apiKeyNew")}
            </Button>
          </ApiKeyCreateDialog>
        </div>

        {profile?.userProfile?.tier === "FREE" && (
          <Alert role="note">
            <KeyRound aria-hidden="true" />
            <AlertDescription>
              <p>{t("userSettings.apiKeyPaidFeature")}</p>
              <ApiKeyUpgradeLink />
            </AlertDescription>
          </Alert>
        )}

        {failure && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" className="h-4 w-4" />
            <AlertTitle className="line-clamp-none">
              {hasList
                ? t("userSettings.keyListRefreshFailed")
                : t("userSettings.apiKeysLoadFailed")}
            </AlertTitle>
            <AlertDescription className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              {!hasList && (
                <span>{t("userSettings.apiKeysLoadFailedDescription")}</span>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={retrying}
                onClick={retry}
              >
                {t("userSettings.apiKeysRetry")}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {initialLoading && (
          <Card>
            <CardContent className="flex items-center justify-center gap-3 py-12 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
              {t("userSettings.apiKeysLoading")}
            </CardContent>
          </Card>
        )}
        {!initialLoading &&
          (hasList || !failure) &&
          (apiKeys.length > 0 ? (
            <div data-credential-list className="space-y-4">
              {apiKeys.map((apiKey) => (
                <ApiKeyCard
                  key={apiKey.id}
                  apiKey={apiKey}
                  newButton={newButton}
                  revokeIdentifier={
                    (nameCounts.get(apiKey.name) ?? 0) > 1
                      ? apiKey.id
                      : undefined
                  }
                />
              ))}
            </div>
          ) : (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center py-12 text-center">
                <div className="mb-4 rounded-full bg-muted p-4">
                  <KeyRound className="h-8 w-8 text-muted-foreground" />
                </div>
                <h2 className="text-xl font-medium">
                  {t("userSettings.apiKeysEmpty")}
                </h2>
                <p className="mt-2 max-w-md text-muted-foreground">
                  {t("userSettings.apiKeysEmptyDescription")}
                </p>
              </CardContent>
            </Card>
          ))}
      </div>
    </>
  );
}
