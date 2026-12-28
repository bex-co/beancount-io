import { TriangleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { useTranslations } from "@/common/hooks/use-translations";

export function LedgerFileLoadWarning({
  paths,
  failedIncludePath,
  unconfirmedPath,
}: {
  paths: readonly string[];
  failedIncludePath?: string;
  /** The file whose include line may or may not have been written. */
  unconfirmedPath?: string;
}) {
  const { t } = useTranslations();
  if (paths.length === 0 && !failedIncludePath && !unconfirmedPath) return null;

  return (
    <Alert className="min-w-0 border-amber-600/40">
      <TriangleAlert />
      <AlertDescription className="min-w-0 wrap-anywhere">
        {failedIncludePath && (
          <p>
            {t("ledgerEditor.addIncludeFailed", {
              path: failedIncludePath,
              main: "main.bean",
            })}
          </p>
        )}
        {unconfirmedPath && (
          <p>
            {t("ledgerEditor.fileSaveUnconfirmed", {
              filename: unconfirmedPath,
            })}
          </p>
        )}
        {[...new Set(paths)].map((path) => (
          <p key={path}>{t("ledgerEditor.fileNotLoaded", { path })}</p>
        ))}
      </AlertDescription>
    </Alert>
  );
}
