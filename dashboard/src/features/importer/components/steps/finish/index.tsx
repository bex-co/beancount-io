import { CheckCircle } from "lucide-react";
import { Button } from "@/common/components/ui/button";
import { Card } from "@/common/components/ui/card";
import { useTranslations } from "@/common/hooks/use-translations";

type FinishStepProps = {
  importedCount: number;
  onFinish: () => void;
  onImportMore: () => void;
};

/**
 * The landed import. A refused one never comes here: it stays on Configure
 * with every choice, its message beside Import (w5/1276).
 */
export function FinishStep({
  importedCount,
  onFinish,
  onImportMore,
}: FinishStepProps) {
  const { t } = useTranslations();

  return (
    <Card className="p-8">
      <div className="flex flex-col items-center space-y-6 text-center">
        {/* Green success icon */}
        <div className="w-16 h-16 rounded-full bg-green-100 dark:bg-green-900/20 flex items-center justify-center">
          <CheckCircle className="w-10 h-10 text-green-600 dark:text-green-400" />
        </div>

        {/* Success message */}
        <div className="space-y-2">
          <h2
            tabIndex={-1}
            className="text-2xl font-bold text-green-600 dark:text-green-400"
          >
            {t("importer.finish.successTitle")}
          </h2>
          <p className="text-base text-muted-foreground">
            {t("importer.finish.successMessage", { count: importedCount })}
          </p>
        </div>

        {/* Action buttons */}
        <div className="flex gap-3">
          <Button onClick={onFinish}>{t("importer.finish.viewJournal")}</Button>
          <Button variant="outline" onClick={onImportMore}>
            {t("importer.finish.importMore")}
          </Button>
        </div>
      </div>
    </Card>
  );
}
