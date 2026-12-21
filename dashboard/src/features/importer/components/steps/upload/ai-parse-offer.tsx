import { FileQuestion, Sparkles } from "lucide-react";
import { Card, CardContent } from "@/common/components/ui/card";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { useFormatCount } from "@/common/hooks/use-format-count";
import type { CsvFileFailure } from "../../../types";

const POSTING_COLUMN_KEYS = {
  currency: "importer.aiOffer.reason.currencyColumn",
  direction: "importer.aiOffer.reason.directionColumn",
  amount: "importer.aiOffer.reason.amountColumn",
} as const;

type Translations = ReturnType<typeof useTranslations>;

/** The reader's words for why the free reading refused the file. */
function reasonText(
  { t, i18n }: Translations,
  formatCount: (value: number) => string,
  reason: CsvFileFailure,
): string {
  switch (reason.kind) {
    case "malformed":
      return t("importer.aiOffer.reason.malformed", { record: reason.record });
    case "columns":
      return reason.line
        ? t("importer.aiOffer.reason.columnsOnLine", {
            line: formatCount(reason.line),
          })
        : t("importer.aiOffer.reason.columns");
    case "unknown-header":
      return t("importer.aiOffer.reason.unknownHeader", {
        line: formatCount(reason.line),
        columns: new Intl.ListFormat(i18n.language, {
          type: "unit",
          style: "short",
        }).format(reason.columns),
      });
    case "posting-column":
      // Only a direction column is found by its values under a blank header.
      return reason.position === undefined
        ? t(POSTING_COLUMN_KEYS[reason.role], { column: reason.column })
        : t("importer.aiOffer.reason.unnamedDirectionColumn", {
            position: formatCount(reason.position),
          });
  }
}

/**
 * A CSV the client could not read. AI parsing spends the account's AI
 * tokens, so it is a choice the user makes, never a silent fallback. The
 * parser's reason comes first, so the reader can fix the file instead
 * (w5/1446).
 */
export function AiParseOffer({
  fileName,
  reason,
  onParseWithAi,
  onReset,
}: {
  fileName: string;
  reason?: CsvFileFailure | null;
  onParseWithAi: () => void;
  onReset: () => void;
}) {
  const translations = useTranslations();
  const formatCount = useFormatCount();
  const { t } = translations;
  return (
    <Card>
      <CardContent className="py-2">
        <div className="mx-auto flex max-w-md flex-col items-center space-y-6 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted">
            <FileQuestion className="h-8 w-8 text-muted-foreground" />
          </div>
          <div className="space-y-2">
            <h3 className="text-lg font-semibold text-foreground">
              {t("importer.aiOffer.title")}
            </h3>
            {fileName && (
              <p className="break-all font-mono text-xs text-muted-foreground">
                {fileName}
              </p>
            )}
            {reason && (
              <p className="text-sm font-medium text-foreground">
                {reasonText(translations, formatCount, reason)}
              </p>
            )}
            <p className="text-sm text-muted-foreground">
              {t("importer.aiOffer.description")}
            </p>
          </div>
          <div className="flex w-full flex-col gap-2 sm:flex-row">
            <Button
              variant="outline"
              className="flex-1"
              size="sm"
              onClick={onReset}
            >
              {t("importer.error.uploadDifferentFile")}
            </Button>
            <Button className="flex-1" size="sm" onClick={onParseWithAi}>
              <Sparkles className="mr-2 h-4 w-4" />
              {t("importer.aiOffer.parseWithAi")}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
