import { useEntryWrite } from "@/common/lib/entry-write/entry-write";
import { useState, useCallback, useEffect, useRef } from "react";
import { useMutation } from "@apollo/client/react";
import { BulkEntriesDocument, LedgerEntryType } from "@/graphql/definitions";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { negateDecimalNumber } from "@/common/lib/beancount/decimal-number";
import { useLedgerPermission } from "@/common/hooks/use-ledger-permission";
import { useTranslations } from "@/common/hooks/use-translations";
import { useWriteOutcome } from "@/common/hooks/use-write-outcome";
import { useLedgerWriteRefresh } from "@/common/hooks/use-apollo-cache";
import { track } from "@/common/analytics";
import type {
  AddEntryInput,
  LedgerTransactionInput,
  LedgerPostingInput,
} from "@/graphql/definitions";
import type { ImportTransaction, ImportResult } from "../types";

export type UseImportSubmitReturn = {
  /**
   * Resolves with the attempt's outcome. A refusal carries the server's
   * message, once, for the Configure form to show beside Import (w5/1276).
   * `openEntries` open the accounts the reader chose to open, in the same
   * all-or-nothing batch (w5/1277).
   */
  submitImport: (
    transactions: ImportTransaction[],
    openEntries?: readonly AddEntryInput[],
  ) => Promise<ImportResult>;
  importResult: ImportResult | null;
  isSubmitting: boolean;
};

/**
 * Hook to handle import submission with GraphQL transformation
 */
export function useImportSubmit(ledgerId: string): UseImportSubmitReturn {
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [bulkEntries] = useMutation(BulkEntriesDocument);
  const entryWrite = useEntryWrite();
  const formatError = useErrorMessage();
  const { t } = useTranslations();
  const { canWrite } = useLedgerPermission();
  const writeOutcome = useWriteOutcome(ledgerId);
  const refreshAfterWrite = useLedgerWriteRefresh();
  const canWriteRef = useRef(canWrite);

  useEffect(() => {
    canWriteRef.current = canWrite;
    // A permission change can unmount the workflow before this hook renders
    // again. Any retained submit callback must fail closed after that too.
    return () => {
      canWriteRef.current = false;
    };
  }, [canWrite]);

  const submitImport = useCallback(
    async (
      transactions: ImportTransaction[],
      openEntries: readonly AddEntryInput[] = [],
    ): Promise<ImportResult> => {
      // One outcome per attempt, reported to analytics bare: the event name
      // answers how often imports land or are refused, and no ledger content
      // leaves the browser (docs/event-taxonomy.md §4).
      const settle = (success: boolean, message: string | null) => {
        const result: ImportResult = {
          success,
          message:
            success || message ? message : t("importer.finish.failedMessage"),
          // bulkEntries is atomic (all-or-nothing): the count follows from
          // the input size since the server reports only overall success.
          successCount: success ? transactions.length : 0,
        };
        setImportResult(result);
        track(success ? "import_completed" : "import_failed", {});
        return result;
      };

      if (!canWriteRef.current) {
        return settle(false, t("common.errors.forbidden"));
      }

      setIsSubmitting(true);
      const startTime = Date.now();
      const before = writeOutcome.snapshot();

      try {
        // Transform to GraphQL input format
        const transactionInputs: LedgerTransactionInput[] = transactions.map(
          (txn) => {
            // `txn.amount` is the signed bank movement on the source account.
            const postings: LedgerPostingInput[] = [
              {
                account: txn.sourceAccount,
                units: {
                  number: txn.amount,
                  currency: txn.currency,
                },
              },
              {
                account: txn.targetAccount,
                units: {
                  number: negateDecimalNumber(txn.amount),
                  currency: txn.currency,
                },
              },
            ];

            return {
              // Already the canonical YYYY-MM-DD the CSV named: no Date
              // instant exists on this path, so no zone can shift the day.
              date: txn.date,
              flag: "*",
              payee: txn.payee,
              narration: txn.description,
              postings,
            };
          },
        );

        // Built once: a retry resends the same batch under the same id.
        const variables = entryWrite.withRequestId({
          ledgerId,
          entries: [
            ...openEntries,
            ...transactionInputs.map((transaction) => ({
              type: LedgerEntryType.Transaction,
              transaction,
            })),
          ],
        });
        const result = await entryWrite.send(() => bulkEntries({ variables }));

        // Ensure minimum 2-second delay for better UX
        const elapsedTime = Date.now() - startTime;
        const remainingTime = Math.max(0, 2000 - elapsedTime);
        if (remainingTime > 0) {
          await new Promise((resolve) => setTimeout(resolve, remainingTime));
        }

        const ok = result.data?.bulkEntries?.success ?? false;
        if (ok) {
          // Every page refetches what it shows, and Out of date takes this
          // commit as the reader's own (w5/1230).
          refreshAfterWrite();
          void writeOutcome.report(before);
        }
        return settle(ok, result.data?.bulkEntries?.message || null);
      } catch (error) {
        console.error("Import error:", error);
        // Handle network/API errors
        return settle(false, formatError(error));
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      ledgerId,
      bulkEntries,
      entryWrite,
      writeOutcome,
      refreshAfterWrite,
      formatError,
      t,
    ],
  );

  return {
    submitImport,
    importResult,
    isSubmitting,
  };
}
