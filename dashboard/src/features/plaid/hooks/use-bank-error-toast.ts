import { useCallback } from "react";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import {
  BANK_LINK_UNREADABLE_TOAST_MS,
  isBankConnectionEnded,
  isBankLinkUnreadable,
} from "../utils/bank-refusal-reason";

/** What the toast of a failed Reconnect or Manage accounts says of its error. */
export function useBankErrorToast() {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  return useCallback(
    (error: Error) =>
      isBankLinkUnreadable(error)
        ? {
            description: t("plaid.bankLinkUnreadable"),
            duration: BANK_LINK_UNREADABLE_TOAST_MS,
          }
        : {
            // In the server's words, which the bank's card then shows too.
            description: isBankConnectionEnded(error)
              ? error.message
              : formatError(error),
            duration: 6000,
          },
    [t, formatError],
  );
}
