import { useEntryWrite } from "@/common/lib/entry-write/entry-write";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation } from "@apollo/client/react";
import { Button } from "@/common/components/ui/button";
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
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import {
  BulkEntriesDocument,
  LedgerEntryType,
  type BulkEntriesMutationVariables,
  type LedgerBalanceInput,
  type LedgerAmountInput,
} from "@/graphql/definitions";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  exceedsLedgerDigits,
  parseDecimalNumber,
} from "@/common/lib/beancount/decimal-number";
import { amountText } from "@/common/lib/beancount/typed-amount";
import { useErrorMessage } from "@/common/lib/errors/error-message";

import {
  AccountCombobox,
  CurrencyCombobox,
} from "@/common/components/ledger-comboboxes";
import { useLedger } from "@/common/hooks/use-ledger";
import { track } from "@/common/analytics";
import { AccountAvailabilityNotice } from "@/common/components/account-availability-notice";
import { ExactAmountInput } from "@/common/components/exact-amount-input";
import { useAccountAvailability } from "@/common/hooks/use-account-availability";
import { usePendingSubmit } from "@/common/hooks/use-pending-submit";
import { isCurrencyToken } from "@/common/lib/beancount/currency-token";
import { useReportDirty } from "@/common/hooks/use-report-dirty";

interface BalanceFormProps {
  ledgerId: string;
  onSuccess?: () => void;
  /** Reports a write in flight, so the dialog can hold its tabs and close. */
  onPendingChange?: (pending: boolean) => void;
  /** Whether the form holds unsaved input (w2/123). */
  onDirtyChange?: (dirty: boolean) => void;
}

// Zod validation schema factory. Required text is trimmed before its
// required check, so whitespace alone is refused rather than sent as "" (w4/334).
const createBalanceSchema = (t: (key: string) => string) =>
  z.object({
    date: z.iso.date(),
    account: z.string().trim().min(1, t("journal.accountRequired")),
    amount: amountText()
      .min(1, t("journal.amountRequired"))
      .refine(
        (val) => parseDecimalNumber(val) !== null,
        t("journal.amountMustBeNumber"),
      )
      .refine((val) => !exceedsLedgerDigits(val), t("common.amountTooLong")),
    currency: z
      .string()
      .trim()
      .min(1, t("journal.currencyRequired"))
      .refine(isCurrencyToken, t("common.currencyFormat")),
  });

/**
 * Form component for creating balance entries
 * Fields: date, account, amount, currency
 * Used to assert account balances at specific dates
 */
export function BalanceForm({
  ledgerId,
  onSuccess,
  onPendingChange,
  onDirtyChange,
}: BalanceFormProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const [addBalance] = useMutation(BulkEntriesDocument);
  const entryWrite = useEntryWrite();
  const [error, setError] = useState<string | null>(null);
  const { primaryCurrency } = useLedger();

  const balanceSchema = createBalanceSchema(t);
  type BalanceFormData = z.infer<typeof balanceSchema>;

  const form = useForm<BalanceFormData>({
    resolver: zodResolver(balanceSchema),
    defaultValues: {
      date: todayIsoDate(),
      account: "",
      amount: "",
      currency: primaryCurrency,
    },
    mode: "onChange",
  });

  const accounts = useAccountAvailability(ledgerId);
  const day = form.watch("date") || null;
  const account = form.watch("account");

  const onSubmit = async (data: BalanceFormData) => {
    try {
      if (accounts.blocks([data.account], data.date)) return;

      // The digits as typed: Beancount infers the assertion's tolerance from
      // them, so `49.70` must not become `49.7` through a double.
      const amountInput: LedgerAmountInput = {
        number: parseDecimalNumber(data.amount) ?? data.amount,
        currency: data.currency,
      };

      // Create balance input
      const balanceInput: LedgerBalanceInput = {
        date: data.date,
        account: data.account,
        amount: amountInput,
      };

      const variables: BulkEntriesMutationVariables = {
        ledgerId,
        entries: [
          ...accounts.openEntries([data.account], data.date),
          { type: LedgerEntryType.Balance, balance: balanceInput },
        ],
      };

      const result = await entryWrite.send(() =>
        addBalance({ variables: entryWrite.withRequestId(variables) }),
      );

      if (result.data?.bulkEntries.success) {
        // Reset form
        form.reset({
          date: todayIsoDate(),
          account: "",
          amount: "",
          currency: primaryCurrency,
        });
        accounts.reset();
        track("directive_added", { directive_type: "balance" });
        onSuccess?.();
        return true;
      } else {
        // Payload message is intentional server feedback (e.g. beancount
        // validation details) — safe to show as-is.
        setError(
          result.data?.bulkEntries.message ||
            t("journal.failedToCreateBalance"),
        );
      }
    } catch (err) {
      if (!isDraftSessionError(err)) setError(formatError(err));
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
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {/* The statement's balance, as the transaction form lays out its
              fields: each named above itself, the account across a phone,
              the amount and its currency beneath. */}
          <div className="grid grid-cols-[minmax(0,1fr)_7rem] items-start gap-x-2 gap-y-3 lg:grid-cols-[10rem_minmax(0,1fr)_9rem_7rem]">
            <FormField
              control={form.control}
              name="date"
              render={({ field }) => (
                <FormItem className="col-span-2 sm:col-span-1 lg:col-span-1">
                  <FormLabel className="text-xs font-medium text-muted-foreground">
                    {t("journal.date")}
                  </FormLabel>
                  <FormControl>
                    <DatePicker
                      disabled={pending}
                      value={field.value}
                      onChange={(newDate) => field.onChange(newDate)}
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
                <FormItem className="col-span-2 lg:col-span-1">
                  <FormLabel className="text-xs font-medium text-muted-foreground">
                    {t("journal.accountLabel")}
                  </FormLabel>
                  <FormControl>
                    <AccountCombobox
                      ledgerId={ledgerId}
                      value={field.value}
                      onValueChange={field.onChange}
                      placeholder={t("journal.accountPlaceholder")}
                    />
                  </FormControl>
                  <FormMessage />
                  <AccountAvailabilityNotice
                    check={accounts}
                    account={account}
                    day={day}
                  />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="amount"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-medium text-muted-foreground">
                    {t("journal.amountLabel")}
                  </FormLabel>
                  <FormControl>
                    <ExactAmountInput
                      placeholder={t("journal.amountPlaceholder")}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="currency"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-medium text-muted-foreground">
                    {t("journal.currencyLabel")}
                  </FormLabel>
                  <FormControl>
                    <CurrencyCombobox
                      ledgerId={ledgerId}
                      value={field.value}
                      onValueChange={field.onChange}
                      placeholder={t("journal.currencyPlaceholder")}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <div className="sticky bottom-0 -mx-1 flex justify-end border-t bg-background px-1 py-3 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
            <Button
              type="submit"
              className="pointer-coarse:h-11"
              disabled={
                !form.formState.isValid || accounts.blocks([account], day)
              }
              loading={pending}
            >
              {t("journal.createBalanceEntry")}
            </Button>
          </div>
        </fieldset>
      </form>
    </Form>
  );
}
