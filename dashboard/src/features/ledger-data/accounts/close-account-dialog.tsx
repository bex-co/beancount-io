import { useEntryWrite } from "@/common/lib/entry-write/entry-write";
import { useId, useState, type RefObject } from "react";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { useMutation } from "@apollo/client/react";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { BulkEntriesDocument, LedgerEntryType } from "@/graphql/definitions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/common/components/ui/dialog";
import { Button } from "@/common/components/ui/button";
import { Label } from "@/common/components/ui/label";
import { DatePicker } from "@/common/components/ui/date-picker";
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { useDiscardDraftGuard } from "@/common/components/discard-draft-guard";
import { X } from "lucide-react";
import { toast } from "sonner";
import type { AccountDirective } from "./types";

/**
 * The day a close is first offered: today, or the account's open date when
 * that is later, since Beancount refuses a close dated before the open
 * (w5/1259).
 */
function offeredCloseDate(openedAt: string): string {
  const today = todayIsoDate();
  return openedAt > today ? openedAt : today;
}

interface CloseAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: AccountDirective | null;
  ledgerId: string;
  onSuccess: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
}

export function CloseAccountDialog({
  open,
  onOpenChange,
  account,
  ledgerId,
  onSuccess,
  returnFocusRef,
  fallbackFocusRef,
}: CloseAccountDialogProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage("entry-write");
  const [error, setError] = useState<string | null>(null);
  const [addEntryClose] = useMutation(BulkEntriesDocument);
  // One in-flight close owns this opening: dismissal waits for it, and its
  // completion cannot land on a later account's confirmation (w4/1085).
  const { run, pending } = usePendingAction();
  const dateId = useId();
  const dateProblemId = useId();

  // Each opening is its own draft, offered when the confirmation opens. The
  // field is locked while a close is in flight, so the busy text and the
  // prepared request always name the same day even if the clock rolls over
  // meanwhile (w4/1084); the next opening starts from its own day.
  const isClosing = open && account !== null && account.closedAt == null;
  const entryWrite = useEntryWrite(isClosing);
  const openKey = isClosing ? account.entryHash : null;
  const [draft, setDraft] = useState<{
    key: string;
    offered: string;
    date: string | undefined;
  } | null>(null);
  if (openKey !== (draft?.key ?? null)) {
    const offered = account ? offeredCloseDate(account.openedAt) : "";
    setDraft(openKey ? { key: openKey, offered, date: offered } : null);
  }
  const closeDate = draft?.date;
  const dateProblem =
    closeDate === undefined
      ? t("page.accounts.closeDateRequired")
      : account && closeDate < account.openedAt
        ? t("page.accounts.closeDateBeforeOpen", {
            account: account.account,
            date: account.openedAt,
          })
        : null;

  const dismiss = () => {
    setError(null);
    onOpenChange(false);
  };
  // A picked date is a draft: leaving asks before discarding it.
  const { requestLeave, confirmation } = useDiscardDraftGuard(
    draft !== null && draft.date !== draft.offered,
    { writing: pending, onLeft: dismiss },
  );
  const handleOpenChange = (v: boolean) => {
    if (v) onOpenChange(true);
    else if (!pending) requestLeave(dismiss);
  };

  const doConfirm = async (): Promise<boolean | void> => {
    if (
      !account ||
      account.closedAt != null ||
      closeDate === undefined ||
      dateProblem
    )
      return;
    const scheduled = closeDate > todayIsoDate();
    setError(null);
    try {
      const variables = entryWrite.withRequestId({
        ledgerId,
        entries: [
          {
            type: LedgerEntryType.Close,
            close: { account: account.account, date: closeDate },
          },
        ],
      });
      const result = await entryWrite.send(() => addEntryClose({ variables }));
      if (result.data?.bulkEntries.success) {
        toast.success(
          scheduled
            ? t("page.accounts.accountCloseScheduledToast", {
                account: account.account,
                date: closeDate,
              })
            : t("page.accounts.accountClosedToast", {
                account: account.account,
              }),
        );
        onSuccess();
        dismiss();
        return true;
      }
      setError(result.data?.bulkEntries.message ?? formatError(undefined));
    } catch (err) {
      if (isDraftSessionError(err)) return;
      setError(formatError(err));
    }
    return undefined;
  };

  const handleConfirm = () => {
    void run(doConfirm);
  };

  return (
    <Dialog open={isClosing} onOpenChange={handleOpenChange}>
      <DialogContent
        busy={pending}
        className="sm:max-w-[440px]"
        onCloseAutoFocus={(event) => {
          restoreFocusOnDialogClose(
            event,
            returnFocusRef?.current,
            fallbackFocusRef?.current,
          );
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <X className="h-4 w-4" />
            {t("page.accounts.closeAccount")}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <DialogDescription className="text-sm">
            {closeDate === undefined
              ? t("page.accounts.closeAccountDescriptionUndated", {
                  account: account?.account ?? "",
                })
              : t("page.accounts.closeAccountDescription", {
                  account: account?.account ?? "",
                  date: closeDate,
                })}
          </DialogDescription>

          <div className="grid gap-2">
            <Label
              htmlFor={dateId}
              data-error={dateProblem !== null}
              className="data-[error=true]:text-destructive"
            >
              {t("page.accounts.closeDate")}
            </Label>
            <DatePicker
              id={dateId}
              disabled={pending}
              value={closeDate}
              onChange={(date) => {
                // A refusal named the date it was sent with.
                setError(null);
                setDraft((current) => current && { ...current, date });
              }}
              aria-invalid={dateProblem !== null}
              aria-describedby={dateProblem ? dateProblemId : undefined}
              className="[&>div]:w-full"
            />
            {dateProblem && (
              <p
                id={dateProblemId}
                role="alert"
                className="text-sm text-destructive"
              >
                {dateProblem}
              </p>
            )}
          </div>

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => handleOpenChange(false)}
          >
            {t("common.cancel")}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={dateProblem !== null}
            loading={pending}
            // Unavailable reads as unavailable in both themes, not as a
            // dimmed version of the brand colour.
            className="disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none"
          >
            {t("page.accounts.closeAccount")}
          </Button>
        </DialogFooter>
        {confirmation}
      </DialogContent>
    </Dialog>
  );
}
