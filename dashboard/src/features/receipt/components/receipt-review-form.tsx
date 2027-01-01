import { useEffect, useMemo, useRef } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "@tanstack/react-router";
import { z } from "zod";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/common/components/ui/form";
import { Input } from "@/common/components/ui/input";
import { ExactAmountInput } from "@/common/components/exact-amount-input";
import { Button } from "@/common/components/ui/button";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import { DatePicker } from "@/common/components/ui/date-picker";
import {
  ISO_PATTERN,
  todayIsoDate,
} from "@/common/components/ui/date-picker-utils";
import { parseStrictCalendarDate } from "@/common/components/ui/date-picker-input";
import {
  AccountCombobox,
  CurrencyCombobox,
} from "@/common/components/ledger-comboboxes";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { EarlierSaveNotice } from "@/common/components/earlier-save-notice";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { useTranslations } from "@/common/hooks/use-translations";
import { useLedger } from "@/common/providers/ledger-provider";
import { usePendingSubmit } from "@/common/hooks/use-pending-submit";
import {
  exceedsLedgerDigits,
  isPositiveDecimalNumber,
  parseDecimalNumber,
} from "@/common/lib/beancount/decimal-number";
import { beancountString } from "@/common/lib/beancount/quoted-string";
import { amountText } from "@/common/lib/beancount/typed-amount";
import { alignLine } from "@/common/lib/editor/monaco-beancount-actions";
import {
  receiptPostingAmounts,
  type ParsedReceipt,
  type ReviewFormData,
} from "../hooks/use-receipt-workflow";
import { isCurrencyToken } from "@/common/lib/beancount/currency-token";
import { currencyMinorDigits } from "@/common/lib/format/format-number";

// Keep the receipt's `yyyy-MM-dd` date as that exact day, defaulting to today
// when it's missing or invalid (e.g. the receipt had no printed date, so the
// backend returned null). It never round-trips through a local midnight.
function toReviewDate(value: string | null): string {
  return (
    (value && parseStrictCalendarDate(value, ISO_PATTERN)) || todayIsoDate()
  );
}

function toReviewAmount(amount: number, currency: string): string {
  const decimal = parseDecimalNumber(String(Math.abs(amount)));
  if (decimal === null) return "";

  const minorDigits = currencyMinorDigits(currency) ?? 0;
  const [whole, fraction = ""] = decimal.split(".");
  return fraction.length < minorDigits
    ? `${whole}.${fraction.padEnd(minorDigits, "0")}`
    : decimal;
}

interface ReceiptReviewFormProps {
  ledgerId: string;
  parsed: ParsedReceipt;
  primaryCurrency: string;
  /** Resolves `true` once the transaction is written. */
  onSubmit: (data: ReviewFormData) => Promise<boolean | void>;
  onReset: () => void;
  /** Why the last Record failed. */
  error?: string;
  /** It was not sent: an earlier one may be in the ledger, on these days. */
  earlier?: string;
  /** What is recorded next is another transaction. */
  onRecordAnother?: () => void;
}

export function ReceiptReviewForm({
  ledgerId,
  parsed,
  primaryCurrency,
  onSubmit,
  onReset,
  error,
  earlier,
  onRecordAnother,
}: ReceiptReviewFormProps) {
  const { t } = useTranslations();
  const { ledgerData } = useLedger();
  const usesGitStorage = ledgerData.bcioOptions?.receiptStorage === "git";
  const receiptCurrency =
    parsed.currency && isCurrencyToken(parsed.currency)
      ? parsed.currency
      : null;
  const initialCurrency = receiptCurrency ?? primaryCurrency;

  // The ledger's own root names: the payment method the reader promises is
  // "an Assets or Liabilities account", and a ledger with
  // `option "name_assets"` names no `Assets:` account (w5/1189).
  const assetsRoot = ledgerData.options.nameAssets || "Assets";
  const liabilitiesRoot = ledgerData.options.nameLiabilities || "Liabilities";
  const expensesRoot = ledgerData.options.nameExpenses || "Expenses";
  const paymentRoots = useMemo(
    () => [assetsRoot, liabilitiesRoot],
    [assetsRoot, liabilitiesRoot],
  );
  const expenseRoots = useMemo(() => [expensesRoot], [expensesRoot]);

  const reviewFormSchema = useMemo(
    () =>
      z.object({
        date: z.iso.date({ message: t("receipt.review.dateRequired") }),
        payee: z.string().min(1, t("receipt.review.payeeRequired")),
        description: z.string().min(1, t("receipt.review.descriptionRequired")),
        direction: z.enum(["purchase", "refund"]),
        amount: amountText()
          .refine(
            (v) => isPositiveDecimalNumber(v),
            t("receipt.review.amountPositive"),
          )
          .refine((v) => !exceedsLedgerDigits(v), t("common.amountTooLong")),
        currency: z
          .string()
          .min(1, t("receipt.review.currencyRequired"))
          .refine(
            (val) => isCurrencyToken(val.trim()),
            t("common.currencyFormat"),
          ),
        expenseAccount: z
          .string()
          .min(1, t("receipt.review.expenseAccountRequired")),
        paymentAccount: z
          .string()
          .min(1, t("receipt.review.paymentAccountRequired")),
        documentAccount: usesGitStorage
          ? z.string().min(1, t("receipt.review.documentAccountRequired"))
          : z.string(),
      }),
    [t, usesGitStorage],
  );

  const form = useForm<ReviewFormData>({
    resolver: zodResolver(reviewFormSchema),
    defaultValues: {
      date: toReviewDate(parsed.date),
      payee: parsed.payee,
      description: parsed.description,
      amount: toReviewAmount(parsed.amount, initialCurrency),
      direction: parsed.amount > 0 ? "refund" : "purchase",
      currency: initialCurrency,
      expenseAccount: parsed.targetAccount ?? "",
      paymentAccount: parsed.sourceAccount ?? "",
      documentAccount: "",
    },
  });

  // While Record is pending the review is locked: the request already holds
  // its values, and an edit made now would be dropped by the success (w4/m48).
  const { submit, pending } = usePendingSubmit(form, (data) =>
    onSubmit({
      ...data,
      documentAccount: usesGitStorage
        ? data.documentAccount
        : data.expenseAccount,
    }),
  );

  // Auto-sync documentAccount from expenseAccount
  const expenseAccount = useWatch({
    control: form.control,
    name: "expenseAccount",
  });
  const prevExpenseRef = useRef("");
  useEffect(() => {
    if (!usesGitStorage) return;
    const docAccount = form.getValues("documentAccount");
    if (docAccount === "" || docAccount === prevExpenseRef.current) {
      form.setValue("documentAccount", expenseAccount);
    }
    prevExpenseRef.current = expenseAccount;
  }, [expenseAccount, form, usesGitStorage]);

  const watched = useWatch({ control: form.control });
  // What leaving would lose. The document account follows the expense account
  // until the reader picks another (w31-routine/714).
  const corrected =
    Object.keys(form.formState.dirtyFields).some(
      (name) => name !== "documentAccount",
    ) ||
    Boolean(
      watched.documentAccount &&
      watched.documentAccount !== watched.expenseAccount,
    );
  const router = useRouter({ warn: false });

  // Use the same posting amounts and layout as the ledger's write.
  const previewDate = watched.date || "YYYY-MM-DD";
  const configuredIndent = ledgerData.favaOptions?.indent ?? 2;
  const indent = " ".repeat(
    configuredIndent < 1 ? 2 : Math.min(configuredIndent, 200),
  );
  const currencyColumn = Math.min(
    ledgerData.favaOptions?.currencyColumn ?? 61,
    200,
  );
  const previewAmount =
    watched.amount && isPositiveDecimalNumber(watched.amount)
      ? watched.amount
      : "0.00";
  const [expenseAmount, paymentAmount] = receiptPostingAmounts(
    previewAmount,
    watched.direction ?? "purchase",
  );
  const currency = watched.currency || primaryCurrency;
  const header = `${previewDate} * ${beancountString(watched.payee || "Payee")} ${beancountString(watched.description || "Description")}`;
  const attachment = usesGitStorage
    ? [
        `${previewDate} document ${watched.documentAccount || watched.expenseAccount || `${expensesRoot}:Account`} ${beancountString(`<${t("receipt.review.receiptFilePath")}>`)} ^rcpt_ID`,
        "",
        `${header} ^rcpt_ID`,
      ]
    : [
        header,
        `${indent}receipt: ${beancountString(`<${t("receipt.review.receiptUrl")}>`)}`,
      ];
  const previewText = [
    ...attachment,
    alignLine(
      `${indent}${watched.expenseAccount || `${expensesRoot}:Account`}  ${expenseAmount} ${currency}`,
      currencyColumn,
    ),
    alignLine(
      `${indent}${watched.paymentAccount || `${assetsRoot}:Account`}  ${paymentAmount} ${currency}`,
      currencyColumn,
    ),
  ].join("\n");

  return (
    <Form {...form}>
      {/* A test of the form alone has no router, and nowhere to leave for. */}
      {router && (
        <PageDraftGuard dirty={corrected} writing={corrected && pending} />
      )}
      <form onSubmit={submit}>
        <fieldset
          disabled={pending}
          className="grid min-w-0 grid-cols-1 gap-2 lg:grid-cols-2 lg:items-start"
        >
          {/* Left column — input fields */}
          <div className="space-y-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  <h2 tabIndex={-1}>{t("receipt.review.receiptDetails")}</h2>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField
                    control={form.control}
                    name="date"
                    render={({ field }) => (
                      <FormItem>
                        {/* The picker has an id of its own. */}
                        <FormLabel htmlFor="receipt-date">
                          {t("receipt.review.date")}
                        </FormLabel>
                        <FormControl>
                          <DatePicker
                            disabled={pending}
                            id="receipt-date"
                            value={field.value}
                            onChange={(d) => field.onChange(d)}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="payee"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("receipt.review.payee")}</FormLabel>
                        <FormControl>
                          <Input
                            placeholder={t("receipt.review.merchantName")}
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name="description"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("receipt.review.description")}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t(
                            "receipt.review.transactionDescription",
                          )}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">
                    {t("receipt.review.receiptType")}
                  </legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    <label className="flex min-h-9 items-center gap-2 text-sm pointer-coarse:min-h-11">
                      <input
                        type="radio"
                        value="purchase"
                        className="size-4 accent-primary"
                        {...form.register("direction")}
                      />
                      {t("receipt.review.purchase")}
                    </label>
                    <label className="flex min-h-9 items-center gap-2 text-sm pointer-coarse:min-h-11">
                      <input
                        type="radio"
                        value="refund"
                        className="size-4 accent-primary"
                        {...form.register("direction")}
                      />
                      {t("receipt.review.refund")}
                    </label>
                  </div>
                </fieldset>

                <div className="grid grid-cols-2 items-start gap-4">
                  <FormField
                    control={form.control}
                    name="amount"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("receipt.review.amount")}</FormLabel>
                        <FormControl>
                          {/* Any precision the exact-decimal schema accepts,
                              like Balance's amount: a fixed cent step made the
                              browser refuse 12.345 before it (w4/982). Its
                              arrow keys step exactly (w4/1021). */}
                          <ExactAmountInput
                            min="0"
                            placeholder="0.00"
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
                        <FormLabel>{t("receipt.review.currency")}</FormLabel>
                        <FormControl>
                          <CurrencyCombobox
                            ledgerId={ledgerId}
                            value={field.value}
                            onValueChange={field.onChange}
                          />
                        </FormControl>
                        {!receiptCurrency && (
                          <FormDescription>
                            {t("receipt.review.currencyFallback")}
                          </FormDescription>
                        )}
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  {t("receipt.review.accounts")}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <FormField
                  control={form.control}
                  name="expenseAccount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t("receipt.review.expenseAccount")}
                      </FormLabel>
                      <FormControl>
                        <AccountCombobox
                          ledgerId={ledgerId}
                          value={field.value}
                          onValueChange={field.onChange}
                          placeholder={t("receipt.review.selectExpenseAccount")}
                          filterRoots={expenseRoots}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="paymentAccount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t("receipt.review.paymentAccount")}
                      </FormLabel>
                      <FormControl>
                        <AccountCombobox
                          ledgerId={ledgerId}
                          value={field.value}
                          onValueChange={field.onChange}
                          placeholder={t("receipt.review.selectPaymentAccount")}
                          filterRoots={paymentRoots}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {usesGitStorage && (
                  <FormField
                    control={form.control}
                    name="documentAccount"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          {t("receipt.review.documentAccount")}
                        </FormLabel>
                        <FormControl>
                          <AccountCombobox
                            ledgerId={ledgerId}
                            value={field.value}
                            onValueChange={field.onChange}
                            placeholder={t(
                              "receipt.review.selectDocumentAccount",
                            )}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}
              </CardContent>
            </Card>
          </div>

          {/* Right column — live preview (sticky) */}
          <div className="sticky top-6 space-y-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  {t("receipt.review.preview")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <pre className="text-xs bg-muted rounded p-3 font-mono overflow-x-auto">
                  {previewText}
                </pre>
              </CardContent>
            </Card>
            {/* Beside Record, where focus returns after a failure. */}
            {earlier && onRecordAnother && !pending ? (
              <EarlierSaveNotice
                ledgerId={ledgerId}
                time={earlier}
                title={t("receipt.workflow.earlierTitle")}
                description={t("receipt.workflow.earlierDescription")}
                journalLabel={t("receipt.success.viewJournal")}
                anotherLabel={t("receipt.review.recordAnother")}
                onAnother={onRecordAnother}
              />
            ) : (
              error &&
              !pending && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )
            )}
            {/* Also without a correction: reading the receipt again would
                spend the AI allowance again. */}
            <DraftSessionNotice />
            {/* The two labels don't fit one row on a phone. */}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={onReset}>
                {t("receipt.review.uploadDifferentReceipt")}
              </Button>
              <Button type="submit" loading={pending}>
                {t("receipt.review.recordTransaction")}
              </Button>
            </div>
          </div>
        </fieldset>
      </form>
    </Form>
  );
}
