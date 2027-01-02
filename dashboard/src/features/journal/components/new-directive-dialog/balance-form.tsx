import { EarlierSaveError } from "@/common/lib/entry-write/earlier-save-error";
import { useEntryWrite } from "@/common/lib/entry-write/entry-write";
import { useId, useRef, useState } from "react";
import { addDays } from "date-fns";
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
import {
  calendarToIsoDate,
  isoDateToCalendar,
  todayIsoDate,
} from "@/common/components/ui/date-picker-utils";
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
import {
  getNewLedgerErrorDetail,
  useErrorMessage,
} from "@/common/lib/errors/error-message";

import {
  AccountCombobox,
  CurrencyCombobox,
} from "@/common/components/ledger-comboboxes";
import { useLedger } from "@/common/providers/ledger-provider";
import { track } from "@/common/analytics";
import { AccountAvailabilityNotice } from "@/common/components/account-availability-notice";
import { AccountCurrencyNotice } from "@/common/components/account-currency-notice";
import { refusesCurrency } from "@/common/lib/beancount/account-currency";
import { useAccountCurrency } from "@/common/hooks/use-account-currency";
import { ExactAmountInput } from "@/common/components/exact-amount-input";
import { useAccountAvailability } from "@/common/hooks/use-account-availability";
import { usePendingSubmit } from "@/common/hooks/use-pending-submit";
import { isCurrencyToken } from "@/common/lib/beancount/currency-token";
import { useReportDirty } from "@/common/hooks/use-report-dirty";
import { EarlierEntryNotice } from "@/common/components/earlier-entry-notice";
import { SubmitAnywayButton } from "@/common/components/submit-anyway-button";

interface BalanceFormProps {
  ledgerId: string;
  onSuccess?: (date: string, account: string) => void;
  /** Reports a write in flight, so the dialog can hold its tabs and close. */
  onPendingChange?: (pending: boolean) => void;
  /** Whether the form holds unsaved input (w2/123). */
  onDirtyChange?: (dirty: boolean) => void;
  /** An earlier save of the entry may be in the ledger: the form asks. */
  onEarlierSave?: () => void;
}

/** The civil day after a `yyyy-MM-dd` day. */
const nextIsoDate = (isoDate: string) =>
  calendarToIsoDate(addDays(isoDateToCalendar(isoDate), 1));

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
  onEarlierSave,
}: BalanceFormProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage("entry-write");
  const [addBalance] = useMutation(BulkEntriesDocument);
  const entryWrite = useEntryWrite();
  // A refusal by the ledger keeps the day it refused. Beancount checks a
  // balance at the start of its day, so a statement's closing balance dated
  // the statement's last day fails whenever the account moved that day
  // (w5/1415). Whatever the ledger said, the next day may be the fix; its
  // message is never read for this (w2/013).
  const [failure, setFailure] = useState<
    { message: string; refusedDate?: string } | EarlierSaveError | null
  >(null);
  const descriptionId = useId();
  const currencyNoticeId = useId();
  const createButton = useRef<HTMLButtonElement>(null);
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
  const accountCurrency = useAccountCurrency(accounts, primaryCurrency);
  const day = form.watch("date") || null;
  const account = form.watch("account");
  const allowed = accounts.currencies(account);
  const currency = form.watch("currency");
  const currencyRefused = refusesCurrency(allowed, currency);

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
          ...entryWrite.keepOpens(
            { ledgerId, balance: balanceInput },
            accounts.openEntries([data.account], data.date),
          ),
          { type: LedgerEntryType.Balance, balance: balanceInput },
        ],
      };

      const result = await entryWrite.saveEntry(
        data.date,
        variables,
        (variables) => addBalance({ variables }),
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
        accountCurrency.reset();
        track("directive_added", { directive_type: "balance" });
        onSuccess?.(balanceInput.date, balanceInput.account);
        return true;
      } else {
        // Payload message is intentional server feedback (e.g. beancount
        // validation details) — safe to show as-is.
        setFailure({
          message:
            result.data?.bulkEntries.message ||
            t("journal.failedToCreateBalance"),
        });
      }
    } catch (err) {
      if (isDraftSessionError(err)) return;
      if (err instanceof EarlierSaveError) {
        setFailure(err);
        onEarlierSave?.();
        return;
      }
      setFailure({
        message: formatError(err),
        refusedDate: getNewLedgerErrorDetail(err) ? data.date : undefined,
      });
    }
  };

  // Each attempt clears the last one's alert, a refused one too (w3-routine/682).
  const { submit, pending } = usePendingSubmit(
    form,
    onSubmit,
    onPendingChange,
    () => setFailure(null),
  );
  useReportDirty(form.formState.isDirty, onDirtyChange);

  // Offered only while the Date field still holds the refused day. It moves
  // the date and nothing else, then hands focus to Create, the next step.
  const refusedDate =
    failure instanceof EarlierSaveError ? undefined : failure?.refusedDate;
  const nextDay = day && refusedDate === day ? nextIsoDate(day) : null;
  const disabled = !form.formState.isValid || accounts.blocks([account], day);

  return (
    <Form {...form}>
      <form onSubmit={submit}>
        <fieldset disabled={pending} className="min-w-0 space-y-6 pt-1 px-1">
          {failure instanceof EarlierSaveError && (
            <EarlierEntryNotice
              ledgerId={ledgerId}
              time={failure.time}
              onAnother={entryWrite.startAnother}
              disabled={disabled}
            />
          )}
          {failure && !(failure instanceof EarlierSaveError) && (
            <Alert variant="destructive">
              <AlertDescription className="gap-3">
                <p className="wrap-anywhere">{failure.message}</p>
                {refusedDate && (
                  <>
                    <p>{t("journal.saveAnywayHint")}</p>
                    <div className="flex flex-wrap gap-2">
                      {nextDay && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-auto min-h-8 shrink whitespace-normal pointer-coarse:min-h-11"
                          onClick={() => {
                            form.setValue("date", nextDay, {
                              shouldDirty: true,
                              shouldValidate: true,
                            });
                            createButton.current?.focus();
                          }}
                        >
                          {t("journal.balanceUseNextDay", { date: nextDay })}
                        </Button>
                      )}
                      <SubmitAnywayButton
                        onAnswer={entryWrite.allowRefused}
                        disabled={disabled}
                      >
                        {t("journal.saveAnyway")}
                      </SubmitAnywayButton>
                    </div>
                  </>
                )}
              </AlertDescription>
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
                  <FormControl aria-describedby={descriptionId}>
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
                      date={day}
                      value={field.value}
                      onValueChange={(value) => {
                        field.onChange(value);
                        const next = accountCurrency.forAccount(
                          "balance",
                          value,
                        );
                        if (next !== null) {
                          // Rechecked only to clear a refusal it no longer
                          // earns ("Currency is required").
                          form.setValue("currency", next, {
                            shouldDirty: true,
                            shouldValidate:
                              form.getFieldState("currency").invalid,
                          });
                        }
                      }}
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
                  <FormControl aria-describedby={descriptionId}>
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
                  <FormControl
                    aria-describedby={
                      currencyRefused ? currencyNoticeId : undefined
                    }
                  >
                    <CurrencyCombobox
                      ledgerId={ledgerId}
                      value={field.value}
                      onValueChange={(value) => {
                        accountCurrency.chosen("balance", value);
                        field.onChange(value);
                      }}
                      preferred={allowed}
                      placeholder={t("journal.currencyPlaceholder")}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Under the amount and its currency, across the form. */}
            {currencyRefused && (
              <AccountCurrencyNotice
                id={currencyNoticeId}
                account={account}
                allowed={allowed}
                currency={currency}
                className="col-span-full"
              />
            )}
          </div>

          <p id={descriptionId} className="text-sm text-muted-foreground">
            {t("journal.balanceCheckedAtStartOfDay")}
          </p>

          <div className="sticky bottom-0 -mx-1 flex justify-end border-t bg-background px-1 py-3 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
            <Button
              ref={createButton}
              type="submit"
              className="pointer-coarse:h-11"
              disabled={disabled}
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
