import { useEntryWrite } from "@/common/lib/entry-write/entry-write";
import { EarlierSaveError } from "@/common/lib/entry-write/earlier-save-error";
import { EarlierSaveNotice } from "@/common/components/earlier-save-notice";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useTranslations } from "@/common/hooks/use-translations";
import { usePendingSubmit } from "@/common/hooks/use-pending-submit";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { useMutation } from "@apollo/client/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { useLedgerWriteRefresh } from "@/common/hooks/use-apollo-cache";
import {
  BulkEntriesDocument,
  BudgetInterval,
  LedgerEntryType,
  type BulkEntriesMutationVariables,
} from "@/graphql/definitions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/common/components/ui/dialog";
import { Button } from "@/common/components/ui/button";
import { Input } from "@/common/components/ui/input";
import { ExactAmountInput } from "@/common/components/exact-amount-input";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/common/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/common/components/ui/select";
import {
  AccountCombobox,
  CurrencyCombobox,
} from "@/common/components/ledger-comboboxes";
import { DatePicker } from "@/common/components/ui/date-picker";
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import { isCurrencyToken } from "@/common/lib/beancount/currency-token";
import { useLedger } from "@/common/providers/ledger-provider";
import { useFiscalYearEnd } from "@/common/hooks/use-fiscal-year-end";
import { availableChartIntervals } from "@/common/lib/fava-options/fiscal-year";
import type { ChartInterval } from "@/common/types/chart";
import {
  BUDGET_INTERVAL_LABEL_KEYS,
  BUDGET_INTERVAL_VALUES,
  budgetAmountForAccount,
  isUnderAccountRoot,
} from "./budget-utils";
import {
  exceedsLedgerDigits,
  parseDecimalNumber,
} from "@/common/lib/beancount/decimal-number";
import { amountText } from "@/common/lib/beancount/typed-amount";
import { useDiscardDraftGuard } from "@/common/components/discard-draft-guard";

const createBudgetSchema = (t: (key: string) => string) =>
  z.object({
    date: z.iso.date(),
    account: z.string().min(1, t("page.budget.budgetAccountRequired")),
    interval: z.union([z.nativeEnum(BudgetInterval), z.literal("")]),
    number: amountText()
      .min(1, t("page.budget.budgetAmountRequired"))
      // Refused here, not by the ledger after sending: "1,2,3" used to go
      // out as typed (w5/1473).
      .refine(
        (val) => parseDecimalNumber(val) !== null,
        t("page.budget.budgetAmountNumber"),
      )
      .refine((val) => !exceedsLedgerDigits(val), t("common.amountTooLong")),
    currency: z
      .string()
      .min(1, t("page.budget.budgetCurrencyRequired"))
      .refine((val) => isCurrencyToken(val.trim()), t("common.currencyFormat")),
  });

type FormData = z.infer<ReturnType<typeof createBudgetSchema>>;

/** A budget precheck carries its reason separately from the GraphQL message. */
function budgetValidationReason(error: unknown): string | null {
  if (!CombinedGraphQLErrors.is(error)) return null;
  for (const { extensions } of error.errors) {
    if (
      extensions?.code !== "VALIDATION_FAILED" ||
      typeof extensions.reason !== "string" ||
      extensions.newLedgerErrors
    ) {
      continue;
    }
    const reason = extensions.reason.trim().replace(/^entry \d+:\s*/u, "");
    if (reason) return reason;
  }
  return null;
}

interface AddBudgetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ledgerId: string;
  onSuccess?: (submitted: { account: string; currency: string }) => void;
  lockedAccount?: string;
  lockedInterval?: BudgetInterval;
  lockedCurrency?: string;
  defaultInterval?: BudgetInterval | "";
  defaultCurrency?: string;
  accountCurrencies?: ReadonlyMap<string, string>;
  accountCurrencyLoading?: boolean;
  /** The amount to start from: the target in force, when updating one. */
  defaultAmount?: string;
  /** Optional registered opener (single-button callers). */
  trigger?: ReactNode;
  /** Explicit opener when multiple controls share this dialog. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** Used when the original opener unmounts after a successful create. */
  fallbackFocusRef?: RefObject<HTMLElement | null>;
}

export function AddBudgetDialog({
  open,
  onOpenChange,
  ledgerId,
  onSuccess,
  lockedAccount,
  lockedInterval,
  lockedCurrency,
  defaultInterval,
  defaultCurrency = "USD",
  accountCurrencies,
  accountCurrencyLoading = false,
  defaultAmount,
  trigger,
  returnFocusRef,
  fallbackFocusRef,
}: AddBudgetDialogProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage("entry-write");
  // The ledger's own income root: a renamed one ("Revenue") counts too.
  const incomeRoot = useLedger().ledgerData.options.nameIncome;
  const fiscalYearEnd = useFiscalYearEnd();
  const schema = useMemo(() => createBudgetSchema(t), [t]);
  const availableIntervals = availableChartIntervals(fiscalYearEnd);
  const intervalOptions = (
    Object.keys(BUDGET_INTERVAL_VALUES) as ChartInterval[]
  )
    .filter((interval) => availableIntervals.includes(interval))
    .map((interval) => ({
      value: BUDGET_INTERVAL_VALUES[interval],
      label: t(BUDGET_INTERVAL_LABEL_KEYS[interval]),
    }));
  const canUseInterval = (value: BudgetInterval | "") =>
    intervalOptions.some((option) => option.value === value);
  const refreshAfterWrite = useLedgerWriteRefresh();
  const [addEntryBudget] = useMutation(BulkEntriesDocument);
  const entryWrite = useEntryWrite(open);
  const [error, setError] = useState<string | EarlierSaveError | null>(null);
  const [currencyWasEdited, setCurrencyWasEdited] = useState(false);
  const initialCurrency = lockedCurrency ?? defaultCurrency;

  const form = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: {
      date: todayIsoDate(),
      account: lockedAccount ?? "",
      interval: lockedInterval ?? defaultInterval ?? BudgetInterval.Monthly,
      number: defaultAmount ?? "",
      currency: initialCurrency,
    },
    mode: "onChange",
  });
  const account = form.watch("account").trim();
  const interval = form.watch("interval");
  const useAccountDefault = lockedCurrency === undefined && !currencyWasEdited;
  const waitingForCurrency =
    useAccountDefault && !!account && accountCurrencyLoading;

  const resetForm = () => {
    form.reset({
      date: todayIsoDate(),
      account: lockedAccount ?? "",
      interval: lockedInterval ?? defaultInterval ?? BudgetInterval.Monthly,
      number: defaultAmount ?? "",
      currency: initialCurrency,
    });
    setCurrencyWasEdited(false);
    setError(null);
  };

  // Each opening is its own draft. A write settles for the opening it was
  // submitted from, so a late success cannot reset or close a later draft
  // (w4/295).
  const opening = useRef(0);
  // The closed dialog stays mounted, so a reset on closing may date from an
  // earlier day: opening resets too, and a new draft starts on the day it
  // opens (w4/986).
  useEffect(() => {
    if (!open) opening.current += 1;
    resetForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onSubmit = async (data: FormData) => {
    const { interval: selectedInterval } = data;
    if (
      waitingForCurrency ||
      selectedInterval === "" ||
      !canUseInterval(selectedInterval)
    )
      return;
    setError(null);
    const submittedFrom = opening.current;
    try {
      const variables: BulkEntriesMutationVariables = {
        ledgerId,
        entries: [
          {
            type: LedgerEntryType.Budget,
            budget: {
              date: data.date,
              account: data.account,
              interval: selectedInterval,
              amount: {
                number: budgetAmountForAccount(
                  data.number,
                  data.account,
                  incomeRoot,
                ),
                currency: data.currency,
              },
            },
          },
        ],
      };
      // Under the id of a save that got no answer, so a corrected budget is
      // not saved beside it (w31-routine/784, as mobile's Add Budget in 785).
      const result = await entryWrite.saveEntry(
        data.date,
        variables,
        (variables) => addEntryBudget({ variables }),
      );

      if (result.data?.bulkEntries.success) {
        onSuccess?.({ account: data.account, currency: data.currency });
        if (opening.current === submittedFrom) onOpenChange(false);
        // The budget is saved; reading the ledger again is a separate step.
        // Awaited inside the mutation, a failed read reported the saved
        // budget as failed and offered the same write again (w4/m41). The
        // refresh only drops the ledger reads, so every page refetches its
        // own (a failure shows there, with its Retry) and Out of date takes
        // this commit as the reader's own (w5/1230).
        refreshAfterWrite();
        return true;
      } else {
        setError(
          result.data?.bulkEntries.message ??
            t("page.budget.budgetFailedToAdd"),
        );
      }
    } catch (err) {
      if (isDraftSessionError(err)) return;
      if (err instanceof EarlierSaveError) {
        setError(err);
        return;
      }
      setError(budgetValidationReason(err) ?? formatError(err));
    }
  };

  // While the write is in flight its draft stays in front: fields are locked,
  // and neither Cancel, Escape nor the close button can dismiss it.
  const { submit, pending } = usePendingSubmit(form, onSubmit);

  const { getValues, setValue } = form;
  useEffect(() => {
    if (!open || !useAccountDefault || pending) return;
    // A reset on open may have run before the account subscription updates.
    if (account !== getValues("account").trim()) return;
    const currency = accountCurrencies?.get(account) ?? initialCurrency;
    if (getValues("currency") !== currency) {
      setValue("currency", currency, { shouldValidate: true });
    }
  }, [
    account,
    accountCurrencies,
    getValues,
    initialCurrency,
    open,
    pending,
    setValue,
    useAccountDefault,
  ]);

  // Cancel, Close, Escape and an outside click ask before discarding typed
  // input (w2/123); an untouched draft closes at once.
  // Read during render: react-hook-form tracks only what a render reads.
  const { requestLeave, confirmation } = useDiscardDraftGuard(
    form.formState.isDirty,
    { writing: open && pending },
  );
  const dismiss = () => {
    resetForm();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => (v ? onOpenChange(true) : requestLeave(dismiss))}
    >
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent
        busy={pending}
        className="sm:max-w-[480px]"
        onCloseAutoFocus={(event) => {
          restoreFocusOnDialogClose(
            event,
            returnFocusRef?.current,
            fallbackFocusRef?.current,
          );
        }}
      >
        <DialogHeader>
          {/* Opened from a budget's card it changes that budget: it says so,
              names the account, and starts from the target in force. */}
          <DialogTitle>
            {lockedAccount
              ? t("page.budget.budgetUpdateForAccount", {
                  account: lockedAccount,
                  currency: initialCurrency,
                })
              : t("page.budget.budgetAddBudget")}
          </DialogTitle>
          <DialogDescription>
            {lockedAccount
              ? t("page.budget.budgetAccountHelp")
              : t("page.budget.budgetDescription")}
          </DialogDescription>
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
                  disabled={
                    !form.formState.isValid ||
                    waitingForCurrency ||
                    !canUseInterval(interval)
                  }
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
                    <FormLabel>{t("page.budget.budgetDate")}</FormLabel>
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
                    <FormLabel>{t("page.accounts.account")}</FormLabel>
                    <FormControl>
                      {lockedAccount ? (
                        <Input value={field.value} disabled />
                      ) : (
                        <AccountCombobox
                          ledgerId={ledgerId}
                          value={field.value}
                          onValueChange={field.onChange}
                          placeholder={t(
                            "page.budget.budgetAccountPlaceholder",
                          )}
                        />
                      )}
                    </FormControl>
                    {/* Updating, the dialog's own description says it. */}
                    {!lockedAccount && (
                      <FormDescription>
                        {t("page.budget.budgetAccountHelp")}
                      </FormDescription>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="interval"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("page.budget.budgetInterval")}</FormLabel>
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={!!lockedInterval}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue
                            placeholder={t("page.budget.budgetSelectInterval")}
                          />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {intervalOptions.map(({ value, label }) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="flex gap-3">
                <FormField
                  control={form.control}
                  name="number"
                  render={({ field }) => (
                    <FormItem className="flex-1">
                      <FormLabel>{t("page.budget.budgetAmount")}</FormLabel>
                      <FormControl>
                        <ExactAmountInput placeholder="500" {...field} />
                      </FormControl>
                      {isUnderAccountRoot(account, incomeRoot) && (
                        <FormDescription>
                          {t("page.budget.budgetIncomeAmountHelp")}
                        </FormDescription>
                      )}
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="currency"
                  render={({ field }) => (
                    <FormItem className="w-28 shrink-0 sm:w-48">
                      <FormLabel>{t("page.budget.budgetCurrency")}</FormLabel>
                      <FormControl>
                        {lockedCurrency !== undefined ? (
                          <Input value={field.value} disabled />
                        ) : (
                          <CurrencyCombobox
                            ledgerId={ledgerId}
                            value={field.value}
                            onValueChange={(value) => {
                              setCurrencyWasEdited(true);
                              field.onChange(value);
                            }}
                            placeholder="USD"
                          />
                        )}
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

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
                  disabled={
                    !form.formState.isValid ||
                    waitingForCurrency ||
                    !canUseInterval(interval)
                  }
                  loading={pending || waitingForCurrency}
                  className="disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none pointer-coarse:h-11"
                >
                  {lockedAccount
                    ? t("page.budget.budgetAddEntry")
                    : t("page.budget.budgetAddBudget")}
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
