import "../../english";
import { useRef } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/common/components/ui/card";
import { Button } from "@/common/components/ui/button";
import { Key, Plus, AlertCircle, Loader2 } from "lucide-react";
import { KeyCreateDialog } from "./key-create-dialog";
import { KeyCard } from "./key-card";
import { usePublicKeys } from "./use-public-keys";
import { useTranslations } from "@/common/hooks/use-translations";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { PageSEO } from "@/common/components/seo/page-seo";

/**
 * Loading state component
 */
function SshKeysSkeleton() {
  const { t } = useTranslations();
  return (
    <Card>
      <CardHeader>
        <CardDescription>{t("userSettings.loadingSshKeys")}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-center justify-center py-12">
          <div className="text-center">
            <Loader2 className="h-8 w-8 animate-spin text-primary mx-auto mb-4" />
            <p className="text-sm text-muted-foreground">
              {t("userSettings.loadingSshKeys")}
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Error state component
 */
function SshKeysError({
  hasList,
  retrying,
  onRetry,
}: {
  hasList: boolean;
  retrying: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslations();
  return (
    <Card role="alert" className="border-destructive/50 bg-destructive/5">
      <CardContent className="flex items-start gap-3 py-6">
        <AlertCircle
          aria-hidden="true"
          className="h-5 w-5 shrink-0 text-destructive"
        />
        <div>
          <h2 className="font-medium text-destructive">
            {hasList
              ? t("userSettings.keyListRefreshFailed")
              : t("userSettings.failedToLoadKeys")}
          </h2>
          {!hasList && (
            <p className="text-sm text-destructive/70">
              {t("userSettings.failedToLoadKeysDescription")}
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            loading={retrying}
            onClick={onRetry}
          >
            {t("common.tryAgain")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Keys settings page component
 * Manages SSH keys for secure repository access
 */
export default function KeysSettingsPage() {
  const { t } = useTranslations();
  const newKeyButton = useRef<HTMLButtonElement>(null);
  const { data, loading, error, refetch } = usePublicKeys();
  const { failure, retrying, retry } = useQueryRetry(error, refetch);
  const keys = data?.listPublicKeys ?? [];
  const hasList = Boolean(data);
  const initialLoading = !hasList && !failure && loading;
  useRefreshFailedToast(hasList ? error : undefined, retry);
  const refresh = () => void refetch().catch(() => undefined);
  const titleCounts = new Map<string, number>();
  for (const { title } of keys) {
    titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  }

  return (
    <>
      <PageSEO
        titleKey="seo.settingsSshKeys.title"
        descriptionKey="seo.settingsSshKeys.description"
        noIndex
      />
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold">{t("userSettings.sshKeys")}</h1>
        <div className="flex items-center justify-start">
          <KeyCreateDialog onListChanged={refresh}>
            <Button ref={newKeyButton} disabled={initialLoading}>
              <Plus className="h-4 w-4 mr-2" />
              {t("userSettings.newSshKey")}
            </Button>
          </KeyCreateDialog>
        </div>
        {failure && (
          <SshKeysError hasList={hasList} retrying={retrying} onRetry={retry} />
        )}
        {initialLoading && <SshKeysSkeleton />}
        {!initialLoading &&
          (hasList || !failure) &&
          (keys.length > 0 ? (
            <div data-credential-list className="space-y-4">
              {keys.map((keyData) => (
                <KeyCard
                  key={keyData.id}
                  keyData={keyData}
                  showFingerprint={(titleCounts.get(keyData.title) ?? 0) > 1}
                  newButton={newKeyButton}
                  onListChanged={refresh}
                />
              ))}
            </div>
          ) : (
            <Card className="border-dashed border-2 border-muted-foreground/25 bg-muted/20">
              <CardContent className="flex flex-col items-center justify-center py-12">
                <div className="p-4 bg-muted/50 rounded-full mb-4">
                  <Key className="h-8 w-8 text-muted-foreground" />
                </div>
                <h2 className="text-xl font-medium text-foreground mb-2">
                  {t("userSettings.noSshKeys")}
                </h2>
                <p className="text-muted-foreground text-center mb-6 max-w-md">
                  {t("userSettings.noSshKeysDescription")}
                </p>
                <KeyCreateDialog
                  fallbackFocusRef={newKeyButton}
                  onListChanged={refresh}
                >
                  <Button variant="outline" size="lg">
                    <Plus className="h-4 w-4 mr-2" />
                    {t("userSettings.createNewKey")}
                  </Button>
                </KeyCreateDialog>
              </CardContent>
            </Card>
          ))}
      </div>
    </>
  );
}
