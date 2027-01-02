import { EarlierSaveError } from "@/common/lib/entry-write/earlier-save-error";
import { useEntryWrite } from "@/common/lib/entry-write/entry-write";
import { useState, useMemo, useEffect, useId, useRef } from "react";
import { useForm, useFieldArray, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useApolloClient, useMutation } from "@apollo/client/react";
import { Button } from "@/common/components/ui/button";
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
import { DatePicker } from "@/common/components/ui/date-picker";
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import { Plus, Trash2 } from "lucide-react";
import {
  AppendLedgerTextDocument,
  BulkEntriesDocument,
  GetLedgerJournalDocument,
  GetLedgerNarrationTransactionsDocument,
  GetLedgerNarrationTransactionsLegacyDocument,
  GetLedgerPayeeTransactionsDocument,
  GetLedgerPayeeTransactionsLegacyDocument,
  LedgerEntryType,
  type BulkEntriesMutationVariables,
  type LedgerTransactionInput,
  type LedgerPostingInput,
} from "@/graphql/definitions";

import { track } from "@/common/analytics";

import {
  AccountCombobox,
  CurrencyCombobox,
  PayeesCombobox,
  NarrationsCombobox,
} from "@/common/components/ledger-comboboxes";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useTranslations } from "@/common/hooks/use-translations";
import { useFormatCount } from "@/common/hooks/use-format-count";
import {
  getNewLedgerErrorDetail,
  getUnbalancedResidual,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { useLedger } from "@/common/providers/ledger-provider";
import {
  applyAutoBalanceToPostings,
  computeAutoBalance,
  isAmountWithoutAccount,
  isEligiblePosting,
  postingCurrency,
  type MissingAmount,
  type TransactionPostingDraft,
} from "./transaction-auto-balance";
import { exceedsLedgerDigits } from "@/common/lib/beancount/decimal-number";
import { parsePostingAmount } from "./posting-amount";
import { transactionSource, type PreparedPosting } from "./transaction-source";
import { splitTransactionNarration } from "@/common/lib/beancount/transaction-narration";
import {
  amountText,
  isCommaDecimalLanguage,
  readableAmount,
} from "@/common/lib/beancount/typed-amount";
import { readTypedPostingAmount } from "./typed-posting-amount";
import { isCompositionKey } from "@/common/lib/keyboard/is-composition-key";
import {
  isMissingTransactionMarkers,
  narrationFromTemplate,
  postingsFromJournalTemplate,
  postingsFromTemplate,
  transactionTemplateFilter,
  type JournalTemplate,
} from "./transaction-template";
import { DirectiveType, isJournalTransaction } from "@/common/types/journal";
import { AccountAvailabilityNotice } from "@/common/components/account-availability-notice";
import { AccountCurrencyNotice } from "@/common/components/account-currency-notice";
import { refusesCurrency } from "@/common/lib/beancount/account-currency";
import { useAccountCurrency } from "@/common/hooks/use-account-currency";
import { ExactAmountInput } from "@/common/components/exact-amount-input";
import { useAccountAvailability } from "@/common/hooks/use-account-availability";
import { usePendingSubmit } from "@/common/hooks/use-pending-submit";
import { isCurrencyToken } from "@/common/lib/beancount/currency-token";
import { useReportDirty } from "@/common/hooks/use-report-dirty";
import { cn } from "@/common/lib/utils/utils";
import { useIsMobile } from "@/common/hooks/use-mobile";
import { EarlierEntryNotice } from "@/common/components/earlier-entry-notice";
import { SubmitAnywayButton } from "@/common/components/submit-anyway-button";

interface TransactionFormProps {
  ledgerId: string;
  onSuccess?: (entry: LedgerTransactionInput) => void;
  /** Reports a write in flight, so the dialog can hold its tabs and close. */
  onPendingChange?: (pending: boolean) => void;
  /** Whether the form holds unsaved input (w2/123). */
  onDirtyChange?: (dirty: boolean) => void;
  /** An earlier save of the entry may be in the ledger: the form asks. */
  onEarlierSave?: () => void;
}

type TransactionFormData = {
  date: string;
  flag: "*" | "!";
  payee?: string;
  narration?: string;
  postings: TransactionPostingDraft[];
};

/**
 * Form component for creating transaction entries
 * Fields: date, payee, narration, postings (array)
 * Features: auto-balance, smart posting management, keyboard shortcuts
 */
export function TransactionForm({
  ledgerId,
  onSuccess,
  onPendingChange,
  onDirtyChange,
  onEarlierSave,
}: TransactionFormProps) {
  const { t, i18n } = useTranslations();
  const formatCount = useFormatCount();
  const commaDecimal = useMemo(
    () => isCommaDecimalLanguage(i18n.language),
    [i18n.language],
  );
  const formatError = useErrorMessage("entry-write");
  const [addTransaction] = useMutation(BulkEntriesDocument);
  const [appendTransaction] = useMutation(AppendLedgerTextDocument);
  const entryWrite = useEntryWrite();
  const [error, setError] = useState<string | EarlierSaveError | null>(null);
  /** The ledger would get an error, and the entry may be right all the same. */
  const [asksAnyway, setAsksAnyway] = useState(false);
  const postingRowsRef = useRef<HTMLDivElement>(null);
  const currencyBeforeAuto = useRef(new Map<string, string>());
  const filledNarration = useRef<ReturnType<
    typeof narrationFromTemplate
  > | null>(null);
  const { primaryCurrency } = useLedger();
  // Blank amounts nothing can be inferred for are refused from the first
  // Create on, not while the reader is still clearing one to retype it.
  const checkBlanks = useRef(false);
  // Postings are cards below `lg`, with no column names over them: a
  // placeholder there names the field in a word, where an example was cut.
  const postingCards = useIsMobile(1024);

  // Zod validation schema for posting with translations. A row may leave
  // its account and amount blank; it is then unused and not sent.
  const postingSchema = useMemo(
    () =>
      z
        .object({
          account: z.string().trim(),
          amount: amountText()
            .refine(
              (val) => val === "" || parsePostingAmount(val) !== null,
              t("journal.amountMustBeNumber"),
            )
            .refine((val) => {
              const amount = parsePostingAmount(val);
              if (!amount) return true;
              const { number, cost, price, totalPrice } = amount;
              return ![
                number,
                cost?.kind === "empty" ? undefined : cost?.number,
                price?.number,
                totalPrice?.number,
              ].some(
                (value) => value !== undefined && exceedsLedgerDigits(value),
              );
            }, t("common.amountTooLong")),
          // Blank takes the ledger's currency; anything typed must be one.
          currency: z
            .string()
            .trim()
            .refine(
              (val) => val === "" || isCurrencyToken(val),
              t("common.currencyFormat"),
            ),
          currencyChosen: z.boolean().optional(),
        })
        // A row without an account is not sent, so an amount on it would be
        // dropped from an entry that still balances (w5/1300).
        .refine((posting) => !isAmountWithoutAccount(posting), {
          path: ["account"],
          message: t("journal.accountRequired"),
        }),
    [t],
  );

  // Zod validation schema for transaction with translations
  const transactionSchema = useMemo(() => {
    const missingMessage = (missing: MissingAmount) =>
      missing.reason === "shared"
        ? t("journal.amountBlankShared", { number: missing.index + 1 })
        : t("journal.amountNothingToBalance", {
            number: missing.index + 1,
            currency: missing.currency,
          });
    return (
      z
        .object({
          date: z.iso.date(),
          // Beancount has no blank transaction status: only Cleared and
          // Pending survive a save (w4/270).
          flag: z.enum(["*", "!"]),
          payee: z.string().trim().optional(),
          narration: z.string().trim().optional(),
          postings: z.array(postingSchema).min(2),
        })
        // A blank amount nothing can be inferred for is refused on its own
        // field, which names the posting and why, gets aria-invalid and is
        // focused. A form-level "Amount is required" named none (w5/1221).
        .superRefine(({ postings }, ctx) => {
          if (!checkBlanks.current) return;
          for (const missing of computeAutoBalance(postings, primaryCurrency)
            .missing) {
            ctx.addIssue({
              code: "custom",
              path: ["postings", missing.index, "amount"],
              message: missingMessage(missing),
            });
          }
        })
    );
  }, [postingSchema, primaryCurrency, t]);

  const form = useForm<TransactionFormData>({
    resolver: zodResolver(transactionSchema),
    defaultValues: {
      date: todayIsoDate(),
      flag: "*",
      postings: [
        {
          account: "",
          amount: "",
          currency: primaryCurrency,
        },
        {
          account: "",
          amount: "",
          currency: primaryCurrency,
        },
      ],
    },
    mode: "onChange",
  });

  const { fields, append, remove, replace } = useFieldArray({
    control: form.control,
    name: "postings",
  });

  // Watch all postings for auto-balance calculation
  const watchedPostings = useWatch({
    control: form.control,
    name: "postings",
  });

  // Auto-add empty posting when all rows are filled (Fava pattern)
  useEffect(() => {
    if (!watchedPostings) return;

    // Check if all postings have an account (not empty)
    const allFilled = watchedPostings.every(
      (posting) => posting.account && posting.account.trim() !== "",
    );

    // If all filled and we have at least 2, add a new empty posting
    if (allFilled && watchedPostings.length >= 2) {
      append(
        {
          account: "",
          amount: "",
          currency: primaryCurrency,
        },
        { shouldFocus: false }, // Don't auto-focus the new row to prevent scroll
      );
    }
  }, [watchedPostings, append, primaryCurrency]);

  const accounts = useAccountAvailability(ledgerId);
  const accountCurrency = useAccountCurrency(accounts, primaryCurrency);
  const currencyNoticeId = useId();
  const day = form.watch("date") || null;
  const postingAccounts = (watchedPostings ?? []).map(
    (posting) => posting.account,
  );

  // Picking a payee or a narration the ledger already has fills the entry
  // from its last transaction, as Fava's form does: the other of the two,
  // the tags, links and postings, keeping the date and status. Only into a form
  // whose other field and postings are still blank, and never over anything
  // typed while the lookup ran. A new payee has no transaction; it, and a
  // failed lookup, leave the form as it is, without a word.
  const client = useApolloClient();
  const readLegacyTemplate = async (
    picked: "payee" | "narration",
    value: string,
    legacy = false,
  ) =>
    picked === "payee"
      ? (
          await client.query({
            query: legacy
              ? GetLedgerPayeeTransactionsLegacyDocument
              : GetLedgerPayeeTransactionsDocument,
            variables: { ledgerId, payee: value },
            fetchPolicy: "network-only",
          })
        ).data?.getLedgerPayeeTransactions
      : (
          await client.query({
            query: legacy
              ? GetLedgerNarrationTransactionsLegacyDocument
              : GetLedgerNarrationTransactionsDocument,
            variables: { ledgerId, narration: value },
            fetchPolicy: "network-only",
          })
        ).data?.getLedgerNarrationTransactions;
  const readJournalTemplate = async (
    picked: "payee" | "narration",
    value: string,
    current: () => boolean,
  ) => {
    const filter = transactionTemplateFilter(picked, value);
    let offset = 0;
    while (current()) {
      const result = await client.query({
        query: GetLedgerJournalDocument,
        variables: {
          ledgerId,
          query: {
            directiveTypes: [DirectiveType.TRANSACTION],
            filter,
            limit: 20,
            offset,
            includeSource: true,
          },
        },
        fetchPolicy: "network-only",
      });
      const page = result.data?.getLedgerJournal;
      if (!page?.data.length) return null;
      const match = (page.data as unknown as JournalTemplate[]).find(
        (entry) =>
          isJournalTransaction(entry) &&
          !entry.not_booked &&
          entry[picked] === value,
      );
      if (match) return match;
      offset += page.data.length;
      if (offset >= page.total) return null;
    }
    return null;
  };
  const fillFromLastTransaction = async (picked: "payee" | "narration") => {
    const other = picked === "payee" ? "narration" : "payee";
    const values = form.getValues();
    const value = values[picked] ?? "";
    const blank = (text: string | undefined) => !text?.trim();
    if (
      blank(value) ||
      !blank(values[other]) ||
      values.postings.some(
        (posting) => !blank(posting.account) || !blank(posting.amount),
      )
    ) {
      return;
    }
    const draft = () =>
      JSON.stringify(form.getValues([picked, other, "postings"]));
    const before = draft();
    const journal = await readJournalTemplate(
      picked,
      value,
      () => draft() === before,
    ).catch(() => null);
    if (draft() !== before) return;
    const legacy = journal
      ? null
      : await readLegacyTemplate(picked, value).catch((error: unknown) =>
          isMissingTransactionMarkers(error)
            ? readLegacyTemplate(picked, value, true).catch(() => null)
            : null,
        );
    const template = journal ?? legacy;
    if (!template || draft() !== before) return;
    if (picked === "narration" && template.payee) {
      form.setValue("payee", template.payee, { shouldDirty: true });
    }
    const narration = narrationFromTemplate(template);
    if (narration.displayed) {
      form.setValue("narration", narration.displayed, { shouldDirty: true });
      filledNarration.current = narration;
    }
    const date = form.getValues("date");
    currencyBeforeAuto.current.clear();
    const canName = (account: string) => {
      const { kind } = accounts.availability(account, date);
      return kind !== "closed" && kind !== "notYetOpen";
    };
    if (journal)
      replace(postingsFromJournalTemplate(journal, primaryCurrency, canName));
    else if (legacy)
      replace(postingsFromTemplate(legacy.postings, primaryCurrency, canName));
  };

  // Calculate auto-balance amount among postings that will be written
  const autoBalanceInfo = useMemo(
    () => computeAutoBalance(watchedPostings ?? [], primaryCurrency),
    [watchedPostings, primaryCurrency],
  );

  // The field check revisits only the field typed in, so a blank amount
  // Create refused stayed flagged once another posting made it inferable.
  // Recheck the flagged amounts whenever the blanks change.
  const missingKey = JSON.stringify(autoBalanceInfo.missing);
  useEffect(() => {
    const flagged = fields.flatMap((_, index) => {
      const name = `postings.${index}.amount` as const;
      return form.getFieldState(name).error ? [name] : [];
    });
    if (flagged.length > 0) void form.trigger(flagged);
  }, [missingKey, fields, form]);

  const onSubmit = async (data: TransactionFormData) => {
    try {
      const named = data.postings.map((posting) => posting.account);
      if (accounts.blocks(named, data.date)) return;

      // The field check has refused any blank amount that cannot be inferred.
      const { balances, elided } = computeAutoBalance(
        data.postings,
        primaryCurrency,
      );
      const balancedPostings = applyAutoBalanceToPostings(
        data.postings,
        balances,
      );

      // Whether postings balance is the ledger's to decide: its tolerance can
      // be configured (`inferred_tolerance_default`) and is not known here, so
      // −10.00 / 9.99 USD may be valid. An UNBALANCED refusal comes back from
      // the write below, naming its residual, with the draft kept (w4/1026).

      // Create postings array - skip empty accounts
      const prepared = balancedPostings.flatMap<PreparedPosting>(
        (posting, index) => {
          if (!isEligiblePosting(posting)) return [];
          return [
            {
              account: posting.account,
              amount:
                elided?.index === index
                  ? null
                  : parsePostingAmount(posting.amount),
              currency: postingCurrency(posting, primaryCurrency),
            },
          ];
        },
      );
      const ledgerPostings = prepared.map<LedgerPostingInput>(
        ({ account, amount, currency }) => {
          if (!amount) return { account };
          const { number, cost, price, totalPrice } = amount;
          const unitCost =
            cost?.kind === "unit"
              ? {
                  number: cost.number,
                  currency: cost.currency,
                  date: cost.date,
                  label: cost.label,
                }
              : undefined;
          return {
            account,
            units: { number, currency },
            ...(unitCost && { cost: unitCost }),
            ...(price && { price }),
            ...(totalPrice && { totalPrice }),
          };
        },
      );

      // Validate we have at least 2 filled postings
      if (ledgerPostings.length < 2) {
        setError(t("journal.atLeastTwoPostings"));
        return;
      }

      // Create transaction input
      // An untouched template may contain literal marker text in its original narration.
      const inherited = filledNarration.current;
      const transactionInput: LedgerTransactionInput = {
        date: data.date,
        flag: data.flag,
        payee: data.payee,
        ...(inherited && inherited.displayed === data.narration
          ? inherited.values
          : splitTransactionNarration(data.narration)),
        postings: ledgerPostings,
      };

      // `prepared` holds the costs that only the text form can write.
      const opens = entryWrite.keepOpens(
        { ledgerId, transactionInput, prepared },
        accounts.openEntries(named, data.date),
      );
      const needsText = prepared.some(
        ({ amount }) =>
          amount?.cost?.kind === "total" || amount?.cost?.kind === "empty",
      );
      let result: { success: boolean; message?: string | null } | undefined;
      if (needsText) {
        const text = transactionSource(
          transactionInput,
          prepared,
          opens.flatMap(({ open }) => (open ? [open.account] : [])),
        );
        if (!text) {
          setError(t("common.errors.badUserInput"));
          return;
        }
        result = (
          await entryWrite.saveEntry(
            data.date,
            { ledgerId, text },
            (variables) => appendTransaction({ variables }),
          )
        ).data?.appendLedgerText;
      } else {
        const variables: BulkEntriesMutationVariables = {
          ledgerId,
          entries: [
            ...opens,
            {
              type: LedgerEntryType.Transaction,
              transaction: transactionInput,
            },
          ],
        };
        result = (
          await entryWrite.saveEntry(data.date, variables, (variables) =>
            addTransaction({ variables }),
          )
        ).data?.bulkEntries;
      }

      if (result?.success) {
        // Reset form
        filledNarration.current = null;
        currencyBeforeAuto.current.clear();
        checkBlanks.current = false;
        form.reset({
          date: todayIsoDate(),
          flag: "*",
          payee: "",
          narration: "",
          postings: [
            {
              account: "",
              amount: "",
              currency: primaryCurrency,
            },
            {
              account: "",
              amount: "",
              currency: primaryCurrency,
            },
          ],
        });
        accounts.reset();
        accountCurrency.reset();
        track("directive_added", { directive_type: "transaction" });
        onSuccess?.(transactionInput);
        return true;
      } else {
        // Payload message is intentional server feedback — safe to show.
        setError(result?.message || t("journal.failedToCreateTransaction"));
      }
    } catch (err) {
      if (isDraftSessionError(err)) return;
      if (err instanceof EarlierSaveError) {
        setError(err);
        onEarlierSave?.();
        return;
      }
      const residual = getUnbalancedResidual(err);
      setError(
        residual
          ? t("journal.postingsUnbalanced", { residual })
          : formatError(err),
      );
      setAsksAnyway(getNewLedgerErrorDetail(err) !== null);
    }
  };

  // Handle keyboard shortcuts
  const handleKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    // An Enter the input method is consuming confirms its composition, not
    // the transaction (w4/965).
    if (isCompositionKey(e.nativeEvent)) return;
    // Ctrl+Enter or Cmd+Enter submits the way Create does: through the
    // browser's own check, so an unfinished number ("1e", "-"), which the
    // input reports as empty, is refused rather than auto-balanced (w4/1014).
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      e.currentTarget.requestSubmit();
    }
  };

  // An explicit Add moves on to the row it made. Its own button becomes that
  // row's neighbour's Remove once there are three rows, so leaving focus
  // there let the next Enter delete a posting (w4/967). The automatic blank
  // row above stays unfocused.
  const addPosting = () => {
    const added = fields.length;
    append(
      {
        account: "",
        amount: "",
        currency: primaryCurrency,
      },
      { shouldFocus: false }, // Focus moves below, without RHF's scroll.
    );
    requestAnimationFrame(() => {
      postingRowsRef.current
        ?.querySelector<HTMLElement>(
          `[data-posting-row="${added}"] input`, // its account, first in the row
        )
        ?.focus();
    });
  };

  // Remove unmounts its own focused button, which left focus on the dialog
  // and sent Tab back to its top (w4/1010). Move on to the posting that takes
  // the removed row's place, or the one before it when the last row went.
  const removePosting = (index: number) => {
    if (fields.length <= 1) return;
    currencyBeforeAuto.current.delete(fields[index].id);
    remove(index);
    const target = Math.min(index, fields.length - 2);
    requestAnimationFrame(() => {
      postingRowsRef.current
        ?.querySelector<HTMLElement>(`[data-posting-row="${target}"] input`)
        ?.focus();
    });
  };

  // Each attempt clears the last one's alert, a refused one too (w3-routine/682).
  const { submit, pending } = usePendingSubmit(
    form,
    onSubmit,
    onPendingChange,
    () => {
      checkBlanks.current = true;
      setError(null);
      setAsksAnyway(false);
    },
  );
  useReportDirty(form.formState.isDirty, onDirtyChange);
  const disabled = accounts.blocks(postingAccounts, day);

  return (
    <Form {...form}>
      <form onSubmit={submit} onKeyDown={handleKeyDown}>
        <fieldset disabled={pending} className="min-w-0 space-y-6 pt-1 px-1">
          {error instanceof EarlierSaveError ? (
            <EarlierEntryNotice
              ledgerId={ledgerId}
              time={error.time}
              onAnother={entryWrite.startAnother}
              disabled={disabled}
            />
          ) : (
            error && (
              <Alert variant="destructive">
                <AlertDescription className="gap-3">
                  <p className="wrap-anywhere">{error}</p>
                  {asksAnyway && (
                    <>
                      <p>{t("journal.saveAnywayHint")}</p>
                      <SubmitAnywayButton
                        onAnswer={entryWrite.allowRefused}
                        disabled={disabled}
                      >
                        {t("journal.saveAnyway")}
                      </SubmitAnywayButton>
                    </>
                  )}
                </AlertDescription>
              </Alert>
            )
          )}

          {/* Every field named above itself: a placeholder goes the moment
              the reader types. Date and status share a line on a phone. */}
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-3 sm:grid-cols-[12rem_auto_minmax(0,1fr)] lg:grid-cols-[10rem_auto_minmax(0,1fr)_minmax(0,1fr)]">
            <FormField
              control={form.control}
              name="date"
              render={({ field }) => (
                <FormItem>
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
              name="flag"
              render={({ field }) => (
                <FormItem>
                  <FormLabel
                    aria-hidden="true"
                    className="text-xs font-medium text-muted-foreground"
                  >
                    {t("common.status")}
                  </FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger
                        className="h-9 w-auto gap-2"
                        aria-label={t("common.status")}
                      >
                        {/* The ledger's flag, then what it means. */}
                        <SelectValue>
                          <span className="font-mono">{field.value}</span>{" "}
                          {field.value === "*" && t("journal.clearedStatus")}
                          {field.value === "!" && t("journal.pendingStatus")}
                        </SelectValue>
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="*">
                        * {t("journal.clearedStatus")}
                      </SelectItem>
                      <SelectItem value="!">
                        ! {t("journal.pendingStatus")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="payee"
              render={({ field }) => (
                <FormItem
                  className="col-span-2 sm:col-span-3 lg:col-span-1"
                  data-transaction-payee
                >
                  <FormLabel className="text-xs font-medium text-muted-foreground">
                    {t("journal.payee")}
                  </FormLabel>
                  <FormControl>
                    <PayeesCombobox
                      // The dialog puts the cursor here; the suggestions wait
                      // for the reader, not cover the postings below.
                      openOnFocus={false}
                      ledgerId={ledgerId}
                      value={field.value ?? ""}
                      onValueChange={field.onChange}
                      onPick={() => void fillFromLastTransaction("payee")}
                      placeholder={t("journal.payeePlaceholder")}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="narration"
              render={({ field }) => (
                <FormItem className="col-span-2 sm:col-span-3 lg:col-span-1">
                  <FormLabel className="text-xs font-medium text-muted-foreground">
                    {t("journal.narration")}
                  </FormLabel>
                  <FormControl>
                    <NarrationsCombobox
                      ledgerId={ledgerId}
                      value={field.value ?? ""}
                      onValueChange={(value) => {
                        filledNarration.current = null;
                        field.onChange(value);
                      }}
                      onPick={() => void fillFromLastTransaction("narration")}
                      placeholder={t("journal.narrationPlaceholder")}
                    />
                  </FormControl>
                  <FormDescription>
                    {t("journal.narrationTagsAndLinksHint", {
                      tagExample: "#trip",
                      linkExample: "^inv-1",
                    })}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-medium">{t("common.postings")}</h3>
            {/* Column names where each posting is one line; every field
                also carries its own name for assistive technology. */}
            <div
              aria-hidden="true"
              className={cn(
                "hidden gap-2 px-1 text-xs font-medium text-muted-foreground lg:grid",
                fields.length > 2
                  ? "lg:grid-cols-[1.5rem_minmax(0,2fr)_minmax(0,1fr)_7rem_2.25rem]"
                  : "lg:grid-cols-[1.5rem_minmax(0,2fr)_minmax(0,1fr)_7rem]",
              )}
            >
              <span />
              <span>{t("journal.account")}</span>
              <span>{t("journal.amountLabel")}</span>
              <span>{t("journal.currencyLabel")}</span>
            </div>

            {/* Its own scroller only where the dialog is wide and the rows are
                lines, and only once they outgrow it; on a phone the dialog
                scrolls, and a second scroller inside it hid postings. */}
            <div className="lg:max-h-[22rem] lg:overflow-y-auto">
              <div ref={postingRowsRef} className="space-y-2 p-1">
                {fields.map((row, index) => {
                  const autoBalance = autoBalanceInfo.balances.get(index);
                  const residuals =
                    autoBalanceInfo.elided?.index === index &&
                    autoBalanceInfo.elided.residuals.length > 0
                      ? autoBalanceInfo.elided.residuals
                      : undefined;
                  const posting = watchedPostings?.[index];
                  const inlineCurrency =
                    posting && parsePostingAmount(posting.amount)?.currency;
                  const ownCurrency = posting
                    ? postingCurrency(posting, primaryCurrency)
                    : "";
                  // A blank row that takes another currency's leftover shows
                  // that currency, as it will be booked (w5/1221).
                  const autoCurrency =
                    autoBalance && autoBalance.currency !== ownCurrency
                      ? autoBalance.currency
                      : null;
                  const account = posting?.account ?? "";
                  const allowed = accounts.currencies(account);
                  const shownCurrency = autoCurrency ?? ownCurrency;
                  const refusedCurrency = (
                    residuals?.map(({ currency }) => currency) ?? [
                      shownCurrency,
                    ]
                  ).find((currency) => refusesCurrency(allowed, currency));
                  const noticeId = `${currencyNoticeId}-${row.id}`;
                  const autoDescriptionId = residuals
                    ? `${noticeId}-auto`
                    : undefined;

                  return (
                    <div
                      key={row.id}
                      data-posting-row={index}
                      className="space-y-1"
                    >
                      {/* A card per posting on a phone or tablet: the account
                          across, its amount and currency beneath. One line
                          per posting where the dialog is wide. */}
                      <div
                        className={cn(
                          "grid items-start gap-2 rounded-lg border p-2 lg:rounded-none lg:border-0 lg:p-0",
                          // A column for Remove only once there is one to
                          // show, so the rows end where the fields above do.
                          fields.length > 2
                            ? "grid-cols-[minmax(0,1fr)_6.5rem_auto] lg:grid-cols-[1.5rem_minmax(0,2fr)_minmax(0,1fr)_7rem_2.25rem]"
                            : "grid-cols-[minmax(0,1fr)_6.5rem] lg:grid-cols-[1.5rem_minmax(0,2fr)_minmax(0,1fr)_7rem]",
                        )}
                      >
                        <div
                          aria-hidden="true"
                          className="hidden h-9 items-center justify-center text-xs font-medium text-muted-foreground lg:flex"
                        >
                          {formatCount(index + 1)}
                        </div>

                        <FormField
                          control={form.control}
                          name={`postings.${index}.account`}
                          render={({ field }) => (
                            <FormItem className="col-span-full lg:col-span-1">
                              <FormLabel className="sr-only">
                                {t("journal.postingAccount", {
                                  number: index + 1,
                                })}
                              </FormLabel>
                              <FormControl>
                                <AccountCombobox
                                  ledgerId={ledgerId}
                                  date={day}
                                  value={field.value}
                                  onValueChange={(value) => {
                                    field.onChange(value);
                                    const currency = accountCurrency.forAccount(
                                      row.id,
                                      value,
                                    );
                                    if (currency !== null) {
                                      currencyBeforeAuto.current.delete(row.id);
                                      form.setValue(
                                        `postings.${index}.currency`,
                                        currency,
                                        { shouldDirty: true },
                                      );
                                    }
                                  }}
                                  placeholder={
                                    postingCards
                                      ? t("journal.account")
                                      : t("journal.accountPlaceholder")
                                  }
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name={`postings.${index}.amount`}
                          // Its row's account is checked with it, so "Account
                          // is required" comes and goes with the amount.
                          rules={{ deps: `postings.${index}.account` }}
                          render={({ field }) => (
                            <FormItem className="relative">
                              <FormLabel className="sr-only">
                                {t("journal.postingAmount", {
                                  number: index + 1,
                                })}
                              </FormLabel>
                              <FormControl aria-describedby={autoDescriptionId}>
                                <ExactAmountInput
                                  inputMode="text"
                                  parseAnnotation={readTypedPostingAmount}
                                  placeholder={
                                    autoBalance
                                      ? readableAmount(
                                          autoBalance.amount,
                                          commaDecimal,
                                        )
                                      : postingCards
                                        ? t("journal.amountLabel")
                                        : t("journal.amountPlaceholder")
                                  }
                                  className={
                                    autoBalance && !field.value
                                      ? // Reserve the auto label's space so the
                                        // right-aligned inferred amount cannot
                                        // run underneath it (w4/1060).
                                        "text-muted-foreground italic pe-14"
                                      : ""
                                  }
                                  {...field}
                                  onChange={(event) => {
                                    const previousCurrency =
                                      currencyBeforeAuto.current.get(row.id);
                                    const cleared =
                                      event.target.value.trim() === "";
                                    if (
                                      cleared &&
                                      previousCurrency !== undefined
                                    ) {
                                      currencyBeforeAuto.current.delete(row.id);
                                      form.setValue(
                                        `postings.${index}.currency`,
                                        previousCurrency,
                                      );
                                    } else if (!cleared && autoCurrency) {
                                      // Typing over a suggestion keeps its
                                      // currency until the amount is cleared.
                                      currencyBeforeAuto.current.set(
                                        row.id,
                                        posting?.currency ?? primaryCurrency,
                                      );
                                      form.setValue(
                                        `postings.${index}.currency`,
                                        autoCurrency,
                                      );
                                    }
                                    field.onChange(event);
                                  }}
                                />
                              </FormControl>
                              {autoBalance && !field.value && (
                                <div className="absolute right-2 top-2 text-xs text-muted-foreground pointer-events-none">
                                  {t("journal.autoAmount")}
                                </div>
                              )}
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name={`postings.${index}.currency`}
                          render={({ field }) => (
                            // The account needs the width; a currency code
                            // does not.
                            <FormItem>
                              <FormLabel className="sr-only">
                                {t("journal.postingCurrency", {
                                  number: index + 1,
                                })}
                              </FormLabel>
                              <FormControl
                                aria-describedby={
                                  refusedCurrency ? noticeId : undefined
                                }
                              >
                                <CurrencyCombobox
                                  ledgerId={ledgerId}
                                  value={
                                    inlineCurrency ??
                                    autoCurrency ??
                                    field.value
                                  }
                                  disabled={Boolean(inlineCurrency)}
                                  onValueChange={(value) => {
                                    currencyBeforeAuto.current.delete(row.id);
                                    accountCurrency.chosen(row.id, value);
                                    form.setValue(
                                      `postings.${index}.currencyChosen`,
                                      Boolean(value.trim()),
                                    );
                                    field.onChange(value);
                                  }}
                                  preferred={allowed}
                                  placeholder={t("journal.currencyPlaceholder")}
                                  className={
                                    autoCurrency
                                      ? "text-muted-foreground italic"
                                      : undefined
                                  }
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        {fields.length > 2 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => removePosting(index)}
                            className="h-9 w-9 shrink-0 p-0 text-muted-foreground hover:text-destructive"
                            aria-label={t("journal.removePosting", {
                              number: index + 1,
                            })}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        ) : null}
                      </div>
                      {residuals && (
                        <div
                          id={autoDescriptionId}
                          className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-2 text-xs text-muted-foreground lg:pl-8"
                        >
                          <div>{t("journal.autoAmount")}</div>
                          {residuals.map(({ amount, currency }) => (
                            <div key={currency} className="min-w-0">
                              <bdi dir="ltr" className="break-all tabular-nums">
                                {readableAmount(amount, commaDecimal)}{" "}
                                {currency}
                              </bdi>
                            </div>
                          ))}
                        </div>
                      )}
                      <AccountAvailabilityNotice
                        check={accounts}
                        account={account}
                        day={day}
                        className="lg:pl-8"
                      />
                      {refusedCurrency && (
                        <AccountCurrencyNotice
                          id={noticeId}
                          account={account}
                          allowed={allowed}
                          currency={refusedCurrency}
                          className="lg:pl-8"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            {/* Named, under the rows it adds to. Past two rows a blank one
                is always waiting, so the choice is not needed. */}
            {fields.length <= 2 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={addPosting}
                className="gap-1.5 text-muted-foreground hover:text-foreground lg:ml-8 pointer-coarse:h-11"
              >
                <Plus aria-hidden="true" className="size-4" />
                {t("journal.addPosting")}
              </Button>
            )}
          </div>

          {/* Always in reach: on a phone the button rides the bottom of the
              scrolling form instead of waiting below every posting. */}
          <div className="sticky bottom-0 -mx-1 flex justify-end border-t bg-background px-1 py-3 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
            <Button
              type="submit"
              className="pointer-coarse:h-11"
              disabled={disabled}
              loading={pending}
            >
              {t("journal.createTransactionEntry")}
            </Button>
          </div>
        </fieldset>
      </form>
    </Form>
  );
}
