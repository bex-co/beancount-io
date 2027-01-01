import { EarlierSaveError } from "@/common/lib/entry-write/earlier-save-error";
import { useEntryWrite } from "@/common/lib/entry-write/entry-write";
import { useState, useCallback, useEffect, useRef } from "react";
import { useRouter } from "@tanstack/react-router";
import { useMutation } from "@apollo/client/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useToast } from "@/common/hooks/use-toast";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { getConfigurationError } from "@/common/lib/errors/configuration-error";
import {
  negateDecimalNumber,
  parseDecimalNumber,
} from "@/common/lib/beancount/decimal-number";
import { useTempAssetUpload } from "@/common/hooks/use-temp-asset-upload";
import { useLedgerWriteRefresh } from "@/common/hooks/use-apollo-cache";
import { useStaysOnPage } from "@/common/lib/router/leave-question";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import {
  ParseReceiptDocument,
  InsertReceiptTransactionDocument,
} from "@/graphql/definitions";

export interface ParsedReceipt {
  // null when the receipt had no clearly visible date; the review form defaults to today
  date: string | null;
  payee: string;
  description: string;
  amount: number;
  currency?: string | null;
  sourceAccount?: string;
  targetAccount?: string;
}

export interface ReviewFormData {
  /** `yyyy-MM-dd` civil day. */
  date: string;
  payee: string;
  description: string;
  amount: string;
  direction: "purchase" | "refund";
  currency: string;
  expenseAccount: string;
  paymentAccount: string;
  documentAccount: string;
}

type WorkflowState =
  | { step: "idle" }
  | { step: "uploading" }
  | { step: "parsing"; objectKey: string }
  | {
      step: "review";
      objectKey: string;
      parsed: ParsedReceipt;
      /** Why the last Record failed; the review keeps what was sent. */
      error?: string;
      /** It was not sent: an earlier Record may be in the ledger, on these
       * days (`EarlierSaveError`). */
      earlier?: string;
    }
  | { step: "success"; formData: ReviewFormData }
  | {
      step: "error";
      message: string;
      /**
       * The deployment has not set up AI parsing or file storage: another
       * try is refused the same way until its operator acts.
       */
      notConfigured?: boolean;
    };

/**
 * The expense and payment sides of the receipt, keeping the entered precision.
 */
export function receiptPostingAmounts(
  typed: string,
  direction: ReviewFormData["direction"],
): [expense: string, payment: string] {
  const amount = parseDecimalNumber(typed) ?? typed.trim();
  const opposite = negateDecimalNumber(amount);
  return direction === "refund" ? [opposite, amount] : [amount, opposite];
}

/**
 * Codes for a request the server refused before writing anything. A lost
 * connection, a server fault or an unknown code may still have recorded the
 * receipt.
 */
const REFUSAL_CODES = new Set([
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "BAD_USER_INPUT",
  "VALIDATION_FAILED",
  "CONFLICT",
  "RATE_LIMITED",
  "RESOURCE_LIMIT_REACHED",
  "OPERATION_NOT_ALLOWED",
  "PREMIUM_REQUIRED",
  "UNBALANCED",
  "CONFIGURATION_ERROR",
]);

function wasRefused(err: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(err) &&
    err.errors.every(({ extensions }) =>
      REFUSAL_CODES.has(String(extensions?.code)),
    )
  );
}

/** How long a toast says how a Record failed: a few sentences, on a page where
 * the reader is busy with something else. */
const LEFT_PAGE_TOAST_MS = 30_000;

export function useReceiptWorkflow(ledgerId: string) {
  const [state, setState] = useState<WorkflowState>({ step: "idle" });
  const { uploadFile } = useTempAssetUpload();
  const [parseReceiptMutation] = useMutation(ParseReceiptDocument);
  const [insertReceiptTransaction] = useMutation(
    InsertReceiptTransactionDocument,
  );
  const entryWrite = useEntryWrite();
  const refreshAfterWrite = useLedgerWriteRefresh();
  const staysOnPage = useStaysOnPage();
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const { toast } = useToast();
  const router = useRouter({ warn: false });
  /** Whether this page can still show how a Record ended. */
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);
  const uploaded = useRef<File | null>(null);
  /** The upload may be gone: the server deletes it once it is recorded. */
  const uploadsAgain = useRef(false);

  const startUpload = useCallback(
    async (file: File) => {
      entryWrite.startAnother();
      uploaded.current = file;
      uploadsAgain.current = false;
      setState({ step: "uploading" });
      const stays = staysOnPage();
      try {
        const { objectKey } = await uploadFile(file);
        // Reading it spends AI tokens, and nobody would see the result.
        if (!(await stays())) {
          setState({ step: "idle" });
          return;
        }
        setState({ step: "parsing", objectKey });

        const result = await parseReceiptMutation({
          variables: { s3ObjectKey: objectKey, ledgerId },
        });

        const rawParsed = result.data?.parseReceipt;
        if (!rawParsed) {
          setState({
            step: "error",
            message: t("receipt.workflow.failedToParse"),
          });
          return;
        }

        const parsed: ParsedReceipt = {
          ...rawParsed,
          sourceAccount: rawParsed.sourceAccount ?? undefined,
          targetAccount: rawParsed.targetAccount ?? undefined,
        };

        setState({ step: "review", objectKey, parsed });
      } catch (err) {
        setState({
          step: "error",
          message: formatError(err),
          notConfigured: Boolean(getConfigurationError(err)),
        });
      }
    },
    [
      entryWrite,
      uploadFile,
      staysOnPage,
      parseReceiptMutation,
      ledgerId,
      t,
      formatError,
    ],
  );

  /**
   * Says why a Record failed once the page was left, with the way to where the
   * reader has to go next (w31-routine/714).
   */
  const reportAfterLeaving = (mayBeRecorded: boolean, reason?: string) => {
    toast({
      // No "Failed" over a Record that may have landed.
      title: t(
        mayBeRecorded
          ? "receipt.workflow.unconfirmedTitle"
          : "receipt.workflow.failedToRecord",
      ),
      description: reason,
      variant: "destructive",
      duration: LEFT_PAGE_TOAST_MS,
      action: {
        label: t(
          mayBeRecorded ? "receipt.success.viewJournal" : "receipt.page.title",
        ),
        onClick: () =>
          void router?.navigate({
            to: mayBeRecorded
              ? "/ledger/$ledgerOwner/$ledgerName/journal"
              : "/ledger/$ledgerOwner/$ledgerName/receipt",
            params: decodeLedgerId(ledgerId),
          }),
      },
    });
  };

  /** Records the reviewed receipt; `true` once the transaction is written. */
  const submit = async (formData: ReviewFormData) => {
    if (state.step !== "review") return false;
    const { parsed } = state;
    let { objectKey } = state;
    // A failed Record returns to the review it was sent from. The form
    // stays mounted with the reader's corrections, and the uploaded receipt
    // is kept, so they can retry without uploading or parsing again (w4/m48).
    const failed = (reason?: string, earlier?: string) => {
      const mayBeRecorded = entryWrite.mayBeSaved();
      const error = [
        reason,
        mayBeRecorded && t("receipt.workflow.recordUnconfirmed"),
      ]
        .filter(Boolean)
        .join(" ");
      if (onScreen.current) {
        setState({
          step: "review",
          objectKey,
          parsed,
          error: error || undefined,
          earlier,
        });
      } else {
        // The Journal, where the message sends the reader, may be on screen
        // from before the write.
        if (mayBeRecorded) refreshAfterWrite();
        reportAfterLeaving(mayBeRecorded, error || undefined);
      }
      return false;
    };

    const [expenseAmount, paymentAmount] = receiptPostingAmounts(
      formData.amount,
      formData.direction,
    );
    const input = {
      date: formData.date,
      payee: formData.payee,
      description: formData.description,
      postings: [
        {
          account: formData.expenseAccount,
          amountNumber: expenseAmount,
          amountCurrency: formData.currency,
        },
        {
          account: formData.paymentAccount,
          amountNumber: paymentAmount,
          amountCurrency: formData.currency,
        },
      ],
      documentAccount: formData.documentAccount,
    };
    try {
      if (uploadsAgain.current && uploaded.current) {
        ({ objectKey } = await uploadFile(uploaded.current));
        uploadsAgain.current = false;
      }
      const result = await entryWrite.saveEntry(
        formData.date,
        { ledgerId, receiptObjectKey: objectKey, input },
        (variables) => insertReceiptTransaction({ variables }),
        (error) => !wasRefused(error),
      );

      const data = result.data?.insertReceiptTransaction;
      if (!data?.success) {
        // The toast's title says it.
        return failed(
          onScreen.current ? t("receipt.workflow.failedToRecord") : undefined,
        );
      }

      if (onScreen.current) {
        setState({ step: "success", formData });
      } else {
        toast({
          title: t("receipt.success.title"),
          description: t("receipt.success.description"),
        });
      }
      // Every page refetches what it shows, and Out of date takes this
      // commit as the reader's own (w5/1230).
      refreshAfterWrite();
      return true;
    } catch (err) {
      if (err instanceof EarlierSaveError) return failed(undefined, err.time);
      // The review already asks the reader to sign in again.
      if (onScreen.current && isDraftSessionError(err)) return failed();
      return failed(formatError(err));
    }
  };

  const reset = useCallback(() => {
    setState({ step: "idle" });
  }, []);

  /** The next Record is of another transaction, with a file of its own. */
  const startAnother = useCallback(() => {
    entryWrite.startAnother();
    uploadsAgain.current = true;
  }, [entryWrite]);

  return { state, startUpload, submit, reset, startAnother };
}
