import { Button } from "@/common/components/ui/button";
import { useLedgerSearchParams } from "@/common/providers/ledger-search-params-provider";
import { useTranslations } from "@/common/hooks/use-translations";
import { clearLedgerFilters } from "@/common/lib/ledger-search-params/clear";
import {
  getErrorMessageKey,
  isRetryableQueryError,
} from "@/common/lib/errors/error-message";
import type { LedgerFilterField } from "@/common/providers/ledger-search-params-provider/context";

const REFUSED_FIELDS: Record<string, LedgerFilterField | undefined> = {
  "common.errors.invalidTimeFilter": "time",
  "common.errors.reversedTimeFilter": "time",
  "common.errors.invalidAccountFilter": "account",
  "common.errors.invalidFilterExpression": "filter",
};

function ClearRefusedFilter({
  field,
  className,
}: {
  field: LedgerFilterField;
  className?: string;
}) {
  const { t } = useTranslations();
  const { searchParams, setSearchParams } = useLedgerSearchParams();
  if (!searchParams[field]) return null;

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => clearLedgerFilters(setSearchParams)}
      className={className}
    >
      {t("component.searchControls.clearAll")}
    </Button>
  );
}

export function ReadErrorAction({
  error,
  onRetry,
  retrying,
  className,
}: {
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}) {
  const { t } = useTranslations();
  if (error !== undefined && !isRetryableQueryError(error)) {
    const field = REFUSED_FIELDS[getErrorMessageKey(error)];
    return field ? (
      <ClearRefusedFilter field={field} className={className} />
    ) : null;
  }
  if (!onRetry) return null;

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={onRetry}
      loading={retrying}
      className={className}
    >
      {t("common.tryAgain")}
    </Button>
  );
}
