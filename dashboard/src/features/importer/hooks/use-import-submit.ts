import {
  gotNoAnswer,
  isRequestIdTaken,
  settlesEarlierTry,
  useEntryWrite,
} from "@/common/lib/entry-write/entry-write";
import { EntryWriteMaybeSavedError } from "@/common/lib/entry-write/entry-write-maybe-saved-error";
import { useState, useCallback, useEffect, useRef } from "react";
import { useMutation } from "@apollo/client/react";
import { BulkEntriesDocument, LedgerEntryType } from "@/graphql/definitions";
import {
  getNewLedgerErrorDetail,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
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
import type { ImportTransaction, ImportResult, SubmitImport } from "../types";

/**
 * The most entries one `bulkEntries` call may carry; the server refuses a
 * longer batch whole. Mirrors `MAX_BULK_ENTRIES` in
 * `backend-cluster/backend-v2/src/features/ledger/utils/bulk-entries-cap.ts`.
 */
const MAX_BULK_ENTRIES = 1000;

export type UseImportSubmitReturn = {
  /**
   * Resolves with the attempt's outcome. A refusal carries the server's
   * message, once, for the Configure form to show beside Import (w5/1276).
   * `openEntries` open the accounts the reader chose to open, in the first
   * batch (w5/1277).
   *
   * The rows go in sequential calls of at most `MAX_BULK_ENTRIES` entries,
   * each all-or-nothing (w5/1532). A refusal after the first call is a
   * partial import: `successCount` says how many of `transactions`, from the
   * front, the ledger already holds.
   *
   * A call that got no answer may have been booked: `unanswered` says which
   * rows it held, and its `requestId` is what the next attempt goes out under
   * as `earlierId` (w31-routine/783).
   */
  submitImport: SubmitImport;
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
  const formatError = useErrorMessage("import");
  const { t } = useTranslations();
  const { canWrite } = useLedgerPermission();
  const writeOutcome = useWriteOutcome(ledgerId);
  const refreshAfterWrite = useLedgerWriteRefresh();
  const canWriteRef = useRef(canWrite);
  /** The ids under which a call got no answer, until the server settles it. */
  const unansweredIds = useRef(new Set<string>());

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
      earlierId?: string,
    ): Promise<ImportResult> => {
      // One outcome per attempt, reported to analytics bare: the event name
      // answers how often imports land or are refused, and no ledger content
      // leaves the browser (docs/event-taxonomy.md §4).
      const settle = (
        success: boolean,
        message: string | null,
        // Each bulkEntries call is atomic (all-or-nothing): the count follows
        // from the batches the server accepted, since it reports only
        // overall success.
        successCount = 0,
        unanswered?: ImportResult["unanswered"],
        allow?: ImportResult["allow"],
      ) => {
        const result: ImportResult = {
          success,
          message:
            success || message ? message : t("importer.finish.failedMessage"),
          successCount,
          ...(unanswered && { unanswered }),
          ...(allow && { allow }),
        };
        setImportResult(result);
        track(success ? "import_completed" : "import_failed", {});
        return result;
      };

      if (!canWriteRef.current) {
        return settle(false, t("common.errors.forbidden"));
      }

      /** The rows of the last call, by their place in it; none for an open. */
      let sentRows: (ImportTransaction | undefined)[] = [];
      /** Why a call failed, and that it may have been booked all the same. */
      const explain = (error: unknown, unanswered: boolean) =>
        [
          // Neither has more to say than the sentence below.
          !(
            error instanceof EntryWriteMaybeSavedError ||
            isRequestIdTaken(error)
          ) &&
            // The ledger counts the entries of a call, and the table its rows.
            formatError(error).replace(
              /\bin entry (\d+)(?= being added to )/g,
              (named, place: string) => {
                const row = sentRows[Number(place)];
                return row ? `in row ${row.rowIndex + 1}` : named;
              },
            ),
          unanswered && t("importer.configure.importUnconfirmed"),
        ]
          .filter(Boolean)
          .join(" ");
      let unanswered: ImportResult["unanswered"];
      let allow: ImportResult["allow"];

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

        // The same rows after an answer that was lost go out with the opens
        // they had, so every batch is cut where it was (w23-routine/557).
        const opens = entryWrite.keepOpens(
          { ledgerId, transactionInputs },
          openEntries,
        );
        const entries: AddEntryInput[] = [
          ...opens,
          ...transactionInputs.map((transaction) => ({
            type: LedgerEntryType.Transaction,
            transaction,
          })),
        ];
        let landed = 0;
        let message: string | null = null;
        let refused = false;
        let start = 0;
        do {
          const batch = {
            ledgerId,
            entries: entries.slice(start, start + MAX_BULK_ENTRIES),
          };
          sentRows = batch.entries.map(
            (_, place) => transactions[start + place - opens.length],
          );
          // Built once per batch: a retry resends it under the same id.
          const variables = entryWrite.withRequestId(
            entryWrite.withAllowance(batch),
          );
          if (start === 0 && earlierId) variables.requestId = earlierId;
          const { requestId } = variables;
          try {
            const result = await entryWrite.send(() =>
              bulkEntries({ variables }),
            );
            unansweredIds.current.delete(requestId);
            message = result.data?.bulkEntries?.message || null;
            refused = !(result.data?.bulkEntries?.success ?? false);
            if (!refused) landed += 1;
          } catch (error) {
            entryWrite.noteRefusal(error, batch);
            if (getNewLedgerErrorDetail(error)) allow = entryWrite.allowRefused;
            const lost = gotNoAnswer(error);
            const known = isRequestIdTaken(error);
            if (lost || known) {
              unansweredIds.current.add(requestId);
            } else if (settlesEarlierTry(error)) {
              unansweredIds.current.delete(requestId);
            }
            if (unansweredIds.current.has(requestId)) {
              const rows = variables.entries.filter(
                (entry) => entry.transaction,
              );
              unanswered = { requestId, count: lost ? rows.length : 0, known };
            }
            // Nothing landed yet: the attempt fails as one request would.
            if (start === 0) throw error;
            console.error("Import error:", error);
            message = explain(error, unanswered !== undefined);
            refused = true;
          }
          start += MAX_BULK_ENTRIES;
        } while (!refused && start < entries.length);
        // Batches land in order from the front, the account openings first.
        const written = Math.max(
          0,
          Math.min(landed * MAX_BULK_ENTRIES, entries.length) - opens.length,
        );

        // Ensure minimum 2-second delay for better UX
        const elapsedTime = Date.now() - startTime;
        const remainingTime = Math.max(0, 2000 - elapsedTime);
        if (remainingTime > 0) {
          await new Promise((resolve) => setTimeout(resolve, remainingTime));
        }

        // Every page refetches what it shows, and Out of date takes this
        // commit as the reader's own (w5/1230); earlier batches of a refused
        // import are in the ledger too.
        if (landed > 0) {
          refreshAfterWrite();
          void writeOutcome.report(before);
        }
        return settle(!refused, message, written, unanswered, allow);
      } catch (error) {
        console.error("Import error:", error);
        // Handle network/API errors
        return settle(
          false,
          explain(error, unanswered !== undefined),
          0,
          unanswered,
          allow,
        );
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
