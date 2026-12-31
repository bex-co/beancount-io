import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/common/components/ui/button";
import {
  exportQueryResultAsCSV,
  withOutOfDateNotice,
} from "../lib/export-utils";
import type { QueryResultTable } from "@/graphql/definitions";
import {
  useOutOfDateNotice,
  type ShownFigures,
} from "@/common/hooks/use-out-of-date-notice";
import { useTranslations } from "@/common/hooks/use-translations";

interface QueryResultExportProps {
  result: QueryResultTable;
  queryString: string;
  /** The card's own: another card's old answer is not in this file. */
  figures?: ShownFigures;
}

export function QueryResultExport({
  result,
  queryString,
  figures,
}: QueryResultExportProps) {
  const { t } = useTranslations();
  const outOfDateNotice = useOutOfDateNotice();

  const handleExport = () => {
    const notice = outOfDateNotice(figures);
    // The browser can refuse to build the download; say so here, where the
    // reader acted, and keep the result for another try (w4/329).
    try {
      exportQueryResultAsCSV(
        notice ? withOutOfDateNotice(result, notice) : result,
        queryString,
      );
    } catch (error) {
      console.error("Failed to download query result:", error);
      toast.error(t("common.downloadFailed"));
    }
  };

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={handleExport}
      className="gap-2"
      title={t("bql.downloadCSV")}
    >
      <Download className="h-4 w-4" />
      <span className="hidden sm:inline">{t("bql.downloadCSV")}</span>
    </Button>
  );
}
