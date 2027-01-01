import { EarlierSaveError } from "@/common/lib/entry-write/earlier-save-error";
import { useEntryWrite } from "@/common/lib/entry-write/entry-write";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@apollo/client/react";
import { BulkEntriesDocument, LedgerEntryType } from "@/graphql/definitions";
import {
  emptyOpenAccountDraft,
  openAccountInput,
  type OpenAccountFormData,
} from "@/common/lib/beancount/open-account-schema";
import { OpenAccountOptionFields } from "@/common/components/open-account-options";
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
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useTranslations } from "@/common/hooks/use-translations";
import { track } from "@/common/analytics";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { useOpenAccountSchema } from "@/common/hooks/use-open-account-schema";
import { usePendingSubmit } from "@/common/hooks/use-pending-submit";
import { useReportDirty } from "@/common/hooks/use-report-dirty";
import { EarlierEntryNotice } from "@/common/components/earlier-entry-notice";

interface OpenAccountFormProps {
  ledgerId: string;
  onSuccess?: (date: string, account: string) => void;
  /** Reports a write in flight, so the dialog can hold its tabs and close. */
  onPendingChange?: (pending: boolean) => void;
  /** Whether the form holds unsaved input (w2/123). */
  onDirtyChange?: (dirty: boolean) => void;
  /** An earlier save of the entry may be in the ledger: the form asks. */
  onEarlierSave?: () => void;
}

export function OpenAccountForm({
  ledgerId,
  onSuccess,
  onPendingChange,
  onDirtyChange,
  onEarlierSave,
}: OpenAccountFormProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage("entry-write");
  const [addEntryOpen] = useMutation(BulkEntriesDocument);
  const entryWrite = useEntryWrite();
  const [error, setError] = useState<string | EarlierSaveError | null>(null);

  const { accountPrefixes, schema } = useOpenAccountSchema(ledgerId);

  const form = useForm<OpenAccountFormData>({
    resolver: zodResolver(schema),
    defaultValues: emptyOpenAccountDraft(),
    mode: "onChange",
  });

  const onSubmit = async (data: OpenAccountFormData) => {
    try {
      const openInput = openAccountInput(data);
      const result = await entryWrite.saveEntry(
        openInput.date,
        {
          ledgerId,
          entries: [{ type: LedgerEntryType.Open, open: openInput }],
        },
        (variables) => addEntryOpen({ variables }),
      );
      if (result.data?.bulkEntries.success) {
        form.reset(emptyOpenAccountDraft());
        track("directive_added", { directive_type: "open" });
        onSuccess?.(openInput.date, openInput.account);
        return true;
      } else {
        // Payload message is intentional server feedback — safe to show.
        setError(
          result.data?.bulkEntries.message ?? t("common.errors.generic"),
        );
      }
    } catch (err) {
      if (isDraftSessionError(err)) return;
      if (err instanceof EarlierSaveError) {
        setError(err);
        onEarlierSave?.();
      } else {
        setError(formatError(err));
      }
    }
  };

  // Each attempt clears the last one's alert, a refused one too (w3-routine/682).
  const { submit, pending } = usePendingSubmit(
    form,
    onSubmit,
    onPendingChange,
    () => setError(null),
  );
  useReportDirty(form.formState.isDirty, onDirtyChange);

  return (
    <Form {...form}>
      <form onSubmit={submit}>
        <fieldset disabled={pending} className="min-w-0 space-y-6 pt-1 px-1">
          {error instanceof EarlierSaveError ? (
            <EarlierEntryNotice
              ledgerId={ledgerId}
              time={error.time}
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

          <div className="grid grid-cols-1 gap-2 md:flex md:items-start md:gap-2">
            <FormField
              control={form.control}
              name="date"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="sr-only">{t("journal.date")}</FormLabel>
                  <FormControl>
                    <DatePicker
                      disabled={pending}
                      value={field.value}
                      onChange={(d) => field.onChange(d)}
                      required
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
                <FormItem className="flex-1">
                  <FormLabel className="sr-only">
                    {t("journal.accountLabel")}
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder={
                        accountPrefixes.length > 0
                          ? `${accountPrefixes[0]}:Bank:Checking`
                          : "Account:SubAccount"
                      }
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
            <OpenAccountOptionFields
              control={form.control}
              disabled={pending}
            />
          </div>

          <div className="flex justify-end">
            <Button
              type="submit"
              className="pointer-coarse:h-11"
              disabled={!form.formState.isValid}
              loading={pending}
            >
              {t("journal.createAccountEntry")}
            </Button>
          </div>
        </fieldset>
      </form>
    </Form>
  );
}
