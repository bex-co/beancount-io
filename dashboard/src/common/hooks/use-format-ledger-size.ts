import { useCallback } from "react";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  formatLedgerSize,
  type SizeRounding,
} from "@/common/lib/format/format-ledger-size";

/** Formats a ledger size in bytes, in the app language (`formatLedgerSize`). */
export function useFormatLedgerSize(): (
  bytes: number,
  rounding?: SizeRounding,
) => string {
  const { i18n } = useTranslations();
  const language = i18n.language;
  return useCallback(
    (bytes: number, rounding?: SizeRounding) =>
      formatLedgerSize(bytes, language, rounding),
    [language],
  );
}
