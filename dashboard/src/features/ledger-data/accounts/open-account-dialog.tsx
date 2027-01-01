import { useEntryWrite } from "@/common/lib/entry-write/entry-write";
import { EarlierSaveError } from "@/common/lib/entry-write/earlier-save-error";
import { EarlierSaveNotice } from "@/common/components/earlier-save-notice";
import { useEffect, useRef, useState, type RefObject } from "react";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@apollo/client/react";
import {
  BulkEntriesDocument,
  LedgerEntryType,
  type BulkEntriesMutationVariables,
} from "@/graphql/definitions";
import {
  emptyOpenAccountDraft,
  openAccountInput,
  type OpenAccountFormData,
} from "@/common/lib/beancount/open-account-schema";
import { OpenAccountOptionFields } from "@/common/components/open-account-options";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/common/components/ui/dialog";
import { Button } from "@/common/components/ui/button";
import { Input } from "@/common/components/ui/input";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/common/components/ui/form";
import { DatePicker } from "@/common/components/ui/date-picker";
import { useOpenAccountSchema } from "@/common/hooks/use-open-account-schema";
import { useWriteOutcome } from "@/common/hooks/use-write-outcome";
import { usePendingSubmit } from "@/common/hooks/use-pending-submit";
import { useDiscardDraftGuard } from "@/common/components/discard-draft-guard";

interface OpenAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ledgerId: string;
  onSuccess?: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}

export function OpenAccountDialog({
  open,
  onOpenChange,
  ledgerId,
  onSuccess,
  returnFocusRef,
}: OpenAccountDialogProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage("entry-write");
  const [addEntryOpen] = useMutation(BulkEntriesDocument);
  const entryWrite = useEntryWrite(open);
  const [error, setError] = useState<string | EarlierSaveError | null>(null);

  const { accountPrefixes, schema } = useOpenAccountSchema(ledgerId);
  const writeOutcome = useWriteOutcome(ledgerId);

  const form = useForm<OpenAccountFormData>({
    resolver: zodResolver(schema),
    defaultValues: emptyOpenAccountDraft(),
    mode: "onChange",
  });

  const resetForm = () => {
    form.reset(emptyOpenAccountDraft());
    setError(null);
  };

  // Each opening is its own draft. A write settles for the opening it was
  // submitted from, so a late success cannot reset or close a later draft
  // (w4/284).
  const opening = useRef(0);
  // The closed dialog stays mounted, so a reset on closing may date from an
  // earlier day: opening resets too, and a new draft starts on the day it
  // opens (w4/986).
  useEffect(() => {
    if (!open) opening.current += 1;
    resetForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onSubmit = async (data: OpenAccountFormData) => {
    setError(null);
    const submittedFrom = opening.current;
    const before = writeOutcome.snapshot();
    try {
      const variables: BulkEntriesMutationVariables = {
        ledgerId,
        entries: [
          {
            type: LedgerEntryType.Open,
            open: openAccountInput(data),
          },
        ],
      };
      // Under the id of a save that got no answer, so a corrected account is
      // not opened beside it (w31-routine/784, as mobile's Open Account in 785).
      const result = await entryWrite.saveEntry(
        data.date,
        variables,
        (variables) => addEntryOpen({ variables }),
      );

      if (result.data?.bulkEntries.success) {
        onSuccess?.();
        if (opening.current === submittedFrom) onOpenChange(false);
        void writeOutcome.report(before);
        return true;
      } else {
        setError(result.data?.bulkEntries.message ?? formatError(undefined));
      }
    } catch (err) {
      if (isDraftSessionError(err)) return;
      if (err instanceof EarlierSaveError) {
        setError(err);
        return;
      }
      setError(formatError(err));
    }
  };

  // While the write is in flight its draft stays in front: fields are locked,
  // and neither Cancel, Escape nor the close button can dismiss it.
  const { submit, pending } = usePendingSubmit(form, onSubmit);

  // Cancel, Close, Escape, an outside click and Back ask before discarding a
  // typed account (w2/134); an untouched draft closes at once.
  // Read during render: react-hook-form tracks only what a render reads.
  const { requestLeave, confirmation } = useDiscardDraftGuard(
    form.formState.isDirty,
    { writing: pending },
  );
  const dismiss = () => onOpenChange(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => (v ? onOpenChange(true) : requestLeave(dismiss))}
    >
      <DialogContent
        busy={pending}
        className="sm:max-w-[480px]"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          restoreFocusOnDialogClose(event, returnFocusRef?.current);
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("page.accounts.openAccount")}</DialogTitle>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={submit}>
            <fieldset disabled={pending} className="min-w-0 space-y-4 pt-2">
              {error instanceof EarlierSaveError ? (
                <EarlierSaveNotice
                  ledgerId={ledgerId}
                  time={error.time}
                  title={t("journal.earlierSaveTitle")}
                  description={t("journal.earlierSaveDescription")}
                  journalLabel={t("journal.earlierSaveJournal")}
                  anotherLabel={t("journal.saveAsAnother")}
                  onAnother={entryWrite.startAnother}
                  disabled={!form.formState.isValid}
                />
              ) : (
                error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )
              )}

              <FormField
                control={form.control}
                name="date"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("page.accounts.openDate")}</FormLabel>
                    <FormControl>
                      <DatePicker
                        disabled={pending}
                        value={field.value}
                        onChange={(d) => field.onChange(d)}
                        className="[&>div]:w-full"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="account"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("page.accounts.accountName")}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder={
                          accountPrefixes.length > 0
                            ? `${accountPrefixes[0]}:Bank:Checking`
                            : t("page.accounts.accountSubAccountPlaceholder")
                        }
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <OpenAccountOptionFields
                control={form.control}
                disabled={pending}
              />

              {/* The two labels don't fit one row on a small phone. */}
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="pointer-coarse:h-11"
                  onClick={() => requestLeave(dismiss)}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="submit"
                  disabled={!form.formState.isValid}
                  loading={pending}
                  // Unavailable reads as unavailable in both themes, not as
                  // a dimmed version of the brand colour.
                  className="disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none pointer-coarse:h-11"
                >
                  {t("page.accounts.openAccount")}
                </Button>
              </div>
            </fieldset>
          </form>
        </Form>
        {confirmation}
      </DialogContent>
    </Dialog>
  );
}
