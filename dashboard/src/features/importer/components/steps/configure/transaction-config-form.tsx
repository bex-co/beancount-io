import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/common/components/ui/form";
import { Button } from "@/common/components/ui/button";
import { Switch } from "@/common/components/ui/switch";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/common/components/ui/alert";
import { AlertCircle, CheckCircle2, CopyCheck } from "lucide-react";
import { cn } from "@/common/lib/utils/utils";
import { useTranslations } from "@/common/hooks/use-translations";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { usePendingSubmit } from "@/common/hooks/use-pending-submit";
import { useStaysOnPage } from "@/common/lib/router/leave-question";
import {
  AccountCombobox,
  CurrencyCombobox,
} from "@/common/components/ledger-comboboxes";
import { AccountMappingTable } from "./account-mapping-table";
import { useAICategorization } from "../../../hooks/use-ai-categorization";
import {
  AICategorizationIncompleteError,
  type AISuggestion,
} from "../../../utils/categorize-in-batches";
import type {
  AmountColumnCurrency,
  ParsedRow,
  ImportResult,
  ImportTransaction,
  SubmitImport,
} from "../../../types";
import {
  buildImportConfigFormValues,
  getValidImportRows,
  retainedRowChoices,
  toImportConfigDraft,
  type ImportConfigDraft,
  type OpenImport,
} from "../../../lib/import-config-draft";
import {
  findHeaderCurrencyConflict,
  findImportCurrencyConflicts,
} from "../../../lib/import-currency-conflicts";
import { useLedger } from "@/common/providers/ledger-provider";
import { isCurrencyToken } from "@/common/lib/beancount/currency-token";
import { useAccountAvailability } from "@/common/hooks/use-account-availability";
import { AccountAvailabilityNotice } from "@/common/components/account-availability-notice";
import { AccountCurrencyNotice } from "@/common/components/account-currency-notice";
import { SubmitAnywayButton } from "@/common/components/submit-anyway-button";
import { refusesCurrency } from "@/common/lib/beancount/account-currency";
import { negateDecimalNumber } from "@/common/lib/beancount/decimal-number";
import { useAccountCurrency } from "@/common/hooks/use-account-currency";
import { useImportDuplicates } from "../../../hooks/use-import-duplicates";
import { rowsStillOpen } from "../../../lib/import-duplicates";
import { importAccountAvailability } from "../../../lib/import-account-availability";
import { looksReversed } from "../../../utils/card-sign";

/** Row numbers a currency conflict names before eliding the rest. */
const CONFLICT_ROWS_SHOWN = 5;

/** The one posting whose account sets Currency: the Source Account's. */
const SOURCE_POSTING = "source";

interface TransactionConfigFormProps {
  rows: ParsedRow[];
  /** The amount column, when its header names its currency (`Amount (EUR)`). */
  amountCurrency?: AmountColumnCurrency;
  ledgerId: string;
  configDraft: ImportConfigDraft | null;
  onConfigDraftChange: (draft: ImportConfigDraft) => void;
  /**
   * Sends the batch, with the accounts the reader chose to open; a refusal
   * leaves this form mounted with its draft.
   */
  onSubmit: SubmitImport;
  onBack: () => void;
  onAiReading?: (reading: boolean) => void;
}

export function TransactionConfigForm({
  rows,
  amountCurrency,
  ledgerId,
  configDraft,
  onConfigDraftChange,
  onSubmit,
  onBack,
  onAiReading,
}: TransactionConfigFormProps) {
  const { t, i18n } = useTranslations();
  const targetsHeadingId = useId();
  const refusalId = useId();
  const currencyNoticeId = useId();
  const reversedHintId = useId();
  const { primaryCurrency, ledgerData } = useLedger();
  const validRows = useMemo(() => getValidImportRows(rows), [rows]);
  const openImport = configDraft?.openImport;

  // Which accounts the ledger can post to on a row's date, and which
  // currencies each one's `open` allows (w5/1277, w0/m13).
  const accounts = useAccountAvailability(ledgerId);
  // A Source Account the ledger opened for one currency sets Currency unless
  // the reader chose one, as a New Entry posting's account does; a remount
  // from the draft keeps whose Currency it was (w5/1563).
  const accountCurrency = useAccountCurrency(
    accounts,
    primaryCurrency,
    configDraft?.currencySetBy
      ? [[SOURCE_POSTING, configDraft.currencySetBy]]
      : undefined,
  );
  const currencySetBy = accountCurrency.setBy;

  const formSchema = useMemo(
    () =>
      z
        .object({
          sourceAccount: z
            .string()
            .min(1, t("importer.configure.sourceAccountRequired")),
          defaultCurrency: z
            .string()
            .min(1, t("importer.configure.currencyRequired"))
            .refine(
              (val) => isCurrencyToken(val.trim()),
              t("common.currencyFormat"),
            ),
          purchasesPositive: z.boolean(),
          transactions: z
            .array(
              z.object({
                id: z.string(),
                rowIndex: z.number(),
                date: z.string(),
                payee: z.string(),
                description: z.string(),
                amount: z.number(),
                amountInput: z.string(),
                amountDecimal: z.string(),
                targetAccount: z.string(),
                selected: z.boolean(),
              }),
            )
            .min(1, t("importer.configure.atLeastOneTransaction")),
        })
        .refine(
          (data) => {
            const selectedTransactions = data.transactions.filter(
              (txn) => txn.selected,
            );
            return selectedTransactions.every(
              (txn) => txn.targetAccount && txn.targetAccount.length > 0,
            );
          },
          {
            message: t("importer.configure.allSelectedNeedAccount"),
            path: ["transactions"],
          },
        )
        .refine((data) => data.transactions.some((txn) => txn.selected), {
          message: t("importer.configure.atLeastOneSelected"),
          path: ["transactions"],
        }),
    [t],
  );

  type FormData = z.infer<typeof formSchema>;

  const defaultValues = useMemo(
    () => buildImportConfigFormValues(rows, configDraft, primaryCurrency),
    // Mount-time defaults only; remount after Back restores the latest draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Saving a Configure edit must not drop a choice for a row Preview holds
  // back as invalid (w4/309); those rows do not change while Configure is open.
  const retainedChoices = useMemo(
    () => retainedRowChoices(rows, configDraft),
    // Mount-time, like the defaults above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const form = useForm<FormData>({
    resolver: zodResolver(formSchema),
    defaultValues,
  });

  // A stored error keeps the language it was validated in; quietly
  // revalidate only the fields already showing one when the language
  // changes, so its text follows without another submit (w4/1086).
  const latestErrorsRef = useRef(form.formState.errors);
  useEffect(() => {
    latestErrorsRef.current = form.formState.errors;
  });
  const previousLanguageRef = useRef(i18n.language);
  useEffect(() => {
    if (previousLanguageRef.current === i18n.language) return;
    previousLanguageRef.current = i18n.language;
    const names = Object.keys(latestErrorsRef.current) as Array<keyof FormData>;
    if (names.length > 0) void form.trigger(names);
    // form identity is stable; the language change is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i18n.language]);

  useEffect(() => {
    const subscription = form.watch((values) => {
      if (!values.transactions) return;
      onConfigDraftChange(
        toImportConfigDraft(
          {
            sourceAccount: values.sourceAccount ?? "",
            defaultCurrency: values.defaultCurrency ?? primaryCurrency,
            purchasesPositive: values.purchasesPositive ?? false,
            transactions: (values.transactions ?? []).flatMap((txn) =>
              txn?.id
                ? [
                    {
                      id: txn.id,
                      rowIndex: txn.rowIndex ?? 0,
                      date: txn.date ?? "",
                      payee: txn.payee ?? "",
                      description: txn.description ?? "",
                      amount: txn.amount ?? 0,
                      amountInput: txn.amountInput ?? "",
                      amountDecimal: txn.amountDecimal ?? "",
                      targetAccount: txn.targetAccount ?? "",
                      selected: txn.selected ?? true,
                    },
                  ]
                : [],
            ),
          },
          retainedChoices,
          currencySetBy(SOURCE_POSTING),
          openImport,
        ),
      );
    });
    return () => subscription.unsubscribe();
  }, [
    form,
    onConfigDraftChange,
    primaryCurrency,
    retainedChoices,
    currencySetBy,
    openImport,
  ]);

  const { categorizeTransactions, loading: aiLoading } =
    useAICategorization(ledgerId);

  const conflictAlertRef = useRef<HTMLDivElement>(null);

  const handleAICategorize = async () => {
    // Targets as AI Fill found them. A target the reader changes while the
    // suggestions are pending is theirs: a late suggestion fills only a row
    // still holding what it held when the request started (w4/323).
    const requested = new Map(
      form
        .getValues("transactions")
        .map((txn) => [txn.id, txn.targetAccount] as const),
    );
    // A batch that fails after earlier ones still fills what those earlier
    // batches suggested, then reports the failure.
    let suggestions: Map<number, AISuggestion>;
    let failure: { cause: unknown } | undefined;
    try {
      suggestions = await categorizeTransactions(
        reversed
          ? validRows.map((row) => ({ ...row, amount: -row.amount }))
          : validRows,
      );
    } catch (err) {
      if (!(err instanceof AICategorizationIncompleteError)) throw err;
      suggestions = err.suggestions;
      failure = { cause: err.cause };
    }
    const currentTransactions = form.getValues("transactions");
    // The rows a suggestion actually filled, which is what the completion
    // message reports (w4/324).
    let applied = 0;
    const updatedTransactions = currentTransactions.map((txn) => {
      const suggestion = suggestions.get(txn.rowIndex);
      if (
        suggestion &&
        suggestion.confidence >= 0.5 &&
        requested.get(txn.id) === txn.targetAccount
      ) {
        applied += 1;
        return {
          ...txn,
          targetAccount: suggestion.targetAccount,
        };
      }
      return txn;
    });
    // Apply each filled row as a scalar update: an aggregate array setValue
    // regenerates every field-array ID, remounting the row being edited and
    // losing its focus/caret even when nothing was applied (w4/1073).
    updatedTransactions.forEach((txn, index) => {
      if (txn === currentTransactions[index]) return;
      form.setValue(`transactions.${index}.targetAccount`, txn.targetAccount, {
        shouldDirty: true,
      });
    });
    if (failure) throw failure.cause;
    return applied;
  };

  // The ledger's answer to the last attempt, shown once beside Import while
  // every row, account and selection stays as it was, so the reader fixes the
  // one row it names and imports again (w5/1276). A new attempt clears it.
  const [refusal, setRefusal] = useState<{
    message: string | null;
    /** It was not refused: it got no answer (w31-routine/783). */
    unanswered: boolean;
    allow?: ImportResult["allow"];
  } | null>(null);

  const staysOnPage = useStaysOnPage();
  /** The user has pressed "Import anyway" (w31-routine/782). */
  const importsUnchecked = useRef(false);
  /** What to look at after an Import that the check for doubles has stopped. */
  const stoppedBy = useRef<"duplicates" | "unchecked" | null>(null);

  /**
   * Whether the ledger was asked about the rows that go out, and the user has
   * seen what it said. Waits for a check that runs, and tries one that failed
   * again.
   */
  const isChecked = async (selected: FormData["transactions"]) => {
    const unfinished = duplicates.unfinished;
    if (!unfinished || !selected.some(({ id }) => unfinished.rows.has(id)))
      return true;
    const stays = staysOnPage();
    const found = await unfinished.finish();
    if (!(await stays())) return false;
    if (selected.some(({ id }) => found.has(id) && !duplicates.has(id)))
      stoppedBy.current = "duplicates";
    else if (selected.some(({ id }) => found.unfinished?.unsure.has(id)))
      stoppedBy.current = "unchecked";
    return stoppedBy.current === null;
  };

  /** The rows that go out, as the ledger gets them. */
  const toImport = (data: FormData): ImportTransaction[] =>
    data.transactions
      .filter((txn) => txn.selected)
      .map((txn) => ({
        rowIndex: txn.rowIndex,
        date: txn.date,
        payee: txn.payee,
        description: txn.description,
        // Never the raw cell: `(12.50)` or comma-decimal `-1.000` would be
        // refused or written as a different number.
        amount: reversed
          ? negateDecimalNumber(txn.amountDecimal)
          : txn.amountDecimal,
        sourceAccount: data.sourceAccount,
        targetAccount: txn.targetAccount,
        currency: data.defaultCurrency,
      }));

  /**
   * The import that is open once one of `transactions`, the rows `ids`, went
   * out: that one got no answer, or an earlier one still has none.
   */
  const openAfter = (
    { requestId, count, known }: NonNullable<ImportResult["unanswered"]>,
    successCount: number,
    transactions: ImportTransaction[],
    ids: string[],
  ): OpenImport | undefined => {
    if (count === 0) {
      return (
        openImport && {
          ...openImport,
          known,
          // Not the same to the server after all, so the user decides.
          sent: known && repeated ? "" : openImport.sent,
        }
      );
    }
    const sent = ids.slice(successCount, successCount + count);
    const booked = (id: string) => duplicates.has(id);
    return {
      requestId,
      rows: [
        ...new Set([
          ...(openImport?.rows ?? []),
          ...sent.filter((id) => !booked(id)),
        ]),
      ],
      marked: [
        ...new Set([...(openImport?.marked ?? []), ...sent.filter(booked)]),
      ],
      sent: JSON.stringify(transactions.slice(successCount)),
      known: false,
    };
  };

  const handleSubmit = async (data: FormData) => {
    const anyway = importsUnchecked.current;
    // One Currency posts every selected row, so a row written in another is
    // refused, and focus moves to the alert saying why (w4/m44).
    if (hasCurrencyConflict) {
      conflictAlertRef.current?.focus();
      return false;
    }
    // Import is disabled while the ledger would refuse a row's account.
    if (availability.refusedIds.size > 0) return false;
    const selectedTransactions = data.transactions.filter(
      (txn) => txn.selected,
    );
    if (!anyway && !(await isChecked(selectedTransactions))) return false;
    const transactions = toImport(data);
    // Rows that may be in the ledger go out under the id of the call that got
    // no answer: the server refuses them if it has had that one. The check
    // above cannot see one that is still being written, or was booked on
    // another account.
    const earlier =
      repeated ||
      (!anyway && selectedTransactions.some(({ id }) => openIds.has(id)))
        ? openImport
        : undefined;
    const result = await onSubmit(
      transactions,
      availability.openEntries,
      ...(earlier ? [earlier.requestId] : []),
    );
    const unanswered = Boolean(result.unanswered);
    if (!result.success && result.successCount > 0) {
      // The import goes in batches, and one refused after the first leaves
      // the earlier ones in the ledger (w5/1532). Those rows are unselected,
      // so Import sends only the rest, and the refusal says how many landed.
      const written = new Set(
        selectedTransactions.slice(0, result.successCount).map((txn) => txn.id),
      );
      form.setValue(
        "transactions",
        form
          .getValues("transactions")
          .map((txn) =>
            written.has(txn.id) ? { ...txn, selected: false } : txn,
          ),
        { shouldDirty: true },
      );
      setRefusal({
        message: t(
          unanswered
            ? "importer.configure.partiallyUnconfirmed"
            : "importer.configure.partiallyImported",
          { count: result.successCount, message: result.message ?? "" },
        ),
        unanswered,
        allow: result.allow,
      });
    } else if (!result.success) {
      const { message, allow } = result;
      setRefusal({ message, unanswered, allow });
    }
    if (!result.success && (earlier || unanswered)) {
      onConfigDraftChange(
        toImportConfigDraft(
          form.getValues(),
          retainedChoices,
          currencySetBy(SOURCE_POSTING),
          // Any other answer settles the earlier one as well.
          result.unanswered &&
            openAfter(
              result.unanswered,
              result.successCount,
              transactions,
              selectedTransactions.map(({ id }) => id),
            ),
        ),
      );
    }
    return result.success;
  };

  // Every control that shapes the payload is frozen while its batch is
  // pending: the request already holds the old values, and success discards
  // the form (w4/280). A refusal unfreezes it and hands focus back to Import.
  const { submit, pending } = usePendingSubmit(
    form,
    handleSubmit,
    undefined,
    () => setRefusal(null),
  );

  const watchedTransactions = form.watch("transactions");
  const watchedCurrency = form.watch("defaultCurrency");
  const watchedSource = form.watch("sourceAccount");

  // A card's file may list purchases as positive (Amex, Discover, Apple
  // Card), and booked as written each one lowers what the card owes. The
  // rows keep the file's signs; everything that books, checks or shows an
  // amount turns them while the switch is on (w32/003).
  const isCard = watchedSource
    .trim()
    .startsWith(`${ledgerData.options.nameLiabilities || "Liabilities"}:`);
  const reversed = isCard && form.watch("purchasesPositive");
  const seemsReversed = useMemo(() => looksReversed(validRows), [validRows]);
  const asksToReverse = seemsReversed && !reversed;
  const bookedRows = useMemo(
    () =>
      reversed
        ? watchedTransactions.map(({ id, date, amountDecimal }) => ({
            id,
            date,
            amountDecimal: negateDecimalNumber(amountDecimal),
          }))
        : watchedTransactions,
    [reversed, watchedTransactions],
  );

  const selectedCount = watchedTransactions.filter(
    (txn) => txn.selected,
  ).length;
  const currencyConflicts = findImportCurrencyConflicts(
    watchedTransactions,
    watchedCurrency,
  );
  const headerConflict = findHeaderCurrencyConflict(
    watchedTransactions,
    watchedCurrency,
    amountCurrency,
  );
  const hasCurrencyConflict =
    headerConflict !== null || currencyConflicts.length > 0;

  // The ledger refuses the whole batch for one account it cannot post to on
  // a row's date: never opened (a typo, a half-typed name), opened later, or
  // closed before. Say so under the field before Import, as New Entry does,
  // and offer to open a new name in the same batch (w5/1277).
  const availability = importAccountAvailability(
    accounts,
    watchedSource,
    watchedTransactions,
  );
  const sourceRow = availability.sourceRow;
  const sourceRefused =
    sourceRow !== null && accounts.blocks([watchedSource], sourceRow.date);
  const sourceMessage = (() => {
    if (!sourceRow) return undefined;
    const status = accounts.availability(watchedSource, sourceRow.date);
    const account = watchedSource.trim();
    const row = String(sourceRow.rowIndex + 1);
    const { date } = sourceRow;
    if (status.kind === "notYetOpen") {
      return t("importer.configure.sourceOpensAfterRow", {
        account,
        openedAt: status.openedAt,
        row,
        date,
      });
    }
    if (status.kind === "closed") {
      return t("importer.configure.sourceClosedBeforeRow", {
        account,
        closedAt: status.closedAt,
        row,
        date,
      });
    }
    // A name never opened is refused on every day: the default text says so.
    return undefined;
  })();

  // Every row posts the Source Account in Currency; one its `open` refuses
  // is said under Currency before Import, which stays available (w5/1563).
  const sourceCurrencies = accounts.currencies(watchedSource);
  const currencyRefused = refusesCurrency(sourceCurrencies, watchedCurrency);

  /** Import would send again what got no answer, and the server books it once. */
  const repeated =
    openImport !== undefined &&
    JSON.stringify(toImport(form.getValues())) === openImport.sent;

  // Rows the ledger already holds start unselected, so a re-upload or an
  // overlapping statement is not booked twice (w2/122); the reader can still
  // select one. Only a change in what is flagged moves a checkbox, so a
  // choice the reader makes afterwards stands.
  const duplicates = useImportDuplicates(
    ledgerId,
    bookedRows,
    watchedSource,
    watchedCurrency,
    openImport,
    repeated,
  );
  const openIds = new Set(
    openImport ? rowsStillOpen(openImport, duplicates) : [],
  );
  /** The import that got no answer was booked: its rows are marked now. */
  const landed = openImport !== undefined && openIds.size === 0;
  const duplicatesKey = [...duplicates].sort().join("\n");
  const flaggedRef = useRef(new Set<string>());
  const autoUnselectedRef = useRef(new Set<string>());
  useEffect(() => {
    const previous = flaggedRef.current;
    const current = new Set(duplicatesKey ? duplicatesKey.split("\n") : []);
    flaggedRef.current = current;
    form.getValues("transactions").forEach((txn, index) => {
      if (current.has(txn.id) && !previous.has(txn.id) && txn.selected) {
        autoUnselectedRef.current.add(txn.id);
        form.setValue(`transactions.${index}.selected`, false, {
          shouldDirty: true,
        });
      } else if (
        !current.has(txn.id) &&
        autoUnselectedRef.current.delete(txn.id) &&
        !txn.selected
      ) {
        form.setValue(`transactions.${index}.selected`, true, {
          shouldDirty: true,
        });
      }
    });
  }, [duplicatesKey, form]);

  // The ledger could not be asked about some rows, or has not answered for
  // long enough, or an earlier import of them may still be going on. They stay
  // selected, and the user decides (w31-routine/782, 783).
  const { missed: checkMissed, unsure: unsureIds } =
    duplicates.unfinished ?? {};
  const uncheckedCount = watchedTransactions.filter(
    (txn) => txn.selected && unsureIds?.has(txn.id),
  ).length;
  const duplicatesRef = useRef<HTMLParagraphElement>(null);
  const uncheckedRef = useRef<HTMLDivElement>(null);
  const importButtonRef = useRef<HTMLButtonElement>(null);
  const { run: runCheck, pending: checking } = usePendingAction();
  const asksAboutUnchecked = uncheckedCount > 0;
  const hasAsked = useRef(false);
  useEffect(() => {
    // The question goes once the ledger has answered, and the focus with it.
    if (
      hasAsked.current &&
      !asksAboutUnchecked &&
      document.activeElement === document.body
    )
      (duplicatesRef.current ?? importButtonRef.current)?.focus({
        preventScroll: true,
      });
    hasAsked.current = asksAboutUnchecked;
  }, [asksAboutUnchecked]);
  const confirmed = landed && refusal?.unanswered;
  // Import, which has the focus after an attempt, has no rows left once they
  // were found, and the focus moves on to the line that counts them.
  const nothingLeft = landed && !pending && selectedCount === 0;
  useEffect(() => {
    const focused = document.activeElement;
    if (
      nothingLeft &&
      (focused === document.body || focused === importButtonRef.current)
    )
      duplicatesRef.current?.focus({ preventScroll: true });
  }, [nothingLeft]);
  useEffect(() => {
    if (pending || !stoppedBy.current) return;
    const notice =
      stoppedBy.current === "duplicates" ? duplicatesRef : uncheckedRef;
    stoppedBy.current = null;
    notice.current?.focus();
  }, [pending]);

  const listRows = (rows: number[]) =>
    new Intl.ListFormat(i18n.language, { type: "unit", style: "short" }).format(
      [
        ...rows.slice(0, CONFLICT_ROWS_SHOWN).map(String),
        ...(rows.length > CONFLICT_ROWS_SHOWN ? ["…"] : []),
      ],
    );
  const listCurrencies = (currencies: readonly string[]) =>
    new Intl.ListFormat(i18n.language, { type: "disjunction" }).format(
      currencies,
    );

  return (
    <Form {...form}>
      <form
        onSubmit={async (event) => {
          await submit(event);
          // The answer is for one try, also for one that the fields refused.
          importsUnchecked.current = false;
        }}
        className="space-y-6"
      >
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 tabIndex={-1}>{t("importer.configure.title")}</h2>
            </CardTitle>
            <CardDescription>
              {t("importer.configure.description")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="sourceAccount"
                render={({ field, fieldState }) => (
                  <FormItem>
                    <FormLabel>
                      {t("importer.configure.sourceAccount")}
                    </FormLabel>
                    <FormControl>
                      <AccountCombobox
                        ledgerId={ledgerId}
                        value={field.value}
                        onValueChange={(value) => {
                          const currency = accountCurrency.forAccount(
                            SOURCE_POSTING,
                            value,
                          );
                          field.onChange(value);
                          if (currency !== null) {
                            // A blank Currency's error clears once filled.
                            form.setValue("defaultCurrency", currency, {
                              shouldDirty: true,
                              shouldValidate:
                                form.getFieldState("defaultCurrency").invalid,
                            });
                          }
                        }}
                        disabled={pending}
                        placeholder={t(
                          "importer.configure.sourceAccountPlaceholder",
                        )}
                        aria-invalid={!!fieldState.error || sourceRefused}
                        className={cn(
                          (!field.value || sourceRefused) &&
                            "border-destructive ring-destructive",
                        )}
                      />
                    </FormControl>
                    <AccountAvailabilityNotice
                      check={accounts}
                      account={field.value}
                      day={sourceRow?.date ?? null}
                      openOn={availability.openOn.get(field.value.trim())}
                      message={sourceMessage}
                      disabled={pending}
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      {t("importer.configure.sourceAccountHint")}
                    </p>
                    {/* The required error, which aria-describedby already
                        points at, as Currency shows its own (w4/322). */}
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="defaultCurrency"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("importer.configure.currency")}</FormLabel>
                    <FormControl
                      aria-describedby={
                        currencyRefused ? currencyNoticeId : undefined
                      }
                    >
                      <CurrencyCombobox
                        ledgerId={ledgerId}
                        value={field.value}
                        onValueChange={(value) => {
                          accountCurrency.chosen(SOURCE_POSTING, value);
                          field.onChange(value);
                        }}
                        preferred={sourceCurrencies}
                        disabled={pending}
                        className={cn(
                          !field.value && "border-destructive ring-destructive",
                        )}
                      />
                    </FormControl>
                    <FormMessage />
                    {currencyRefused && (
                      <AccountCurrencyNotice
                        id={currencyNoticeId}
                        account={watchedSource}
                        allowed={sourceCurrencies}
                        currency={field.value}
                      />
                    )}
                    <p className="text-xs text-muted-foreground mt-1">
                      {t("importer.configure.currencyHint")}
                    </p>
                  </FormItem>
                )}
              />
            </div>

            {isCard && (
              <FormField
                control={form.control}
                name="purchasesPositive"
                render={({ field }) => (
                  <FormItem
                    className={cn(
                      "flex items-start justify-between gap-4 rounded-lg border p-4",
                      asksToReverse && "border-primary",
                    )}
                  >
                    <div className="space-y-1">
                      <FormLabel className="leading-snug">
                        {t("importer.configure.purchasesPositive")}
                      </FormLabel>
                      <FormDescription>
                        {t("importer.configure.purchasesPositiveHint")}
                      </FormDescription>
                      {asksToReverse && (
                        <p
                          id={reversedHintId}
                          role="status"
                          className="text-sm font-medium"
                        >
                          {t("importer.configure.looksReversed")}
                        </p>
                      )}
                    </div>
                    {/* AI Fill reads the signs, so they hold while it runs. */}
                    <FormControl
                      aria-describedby={
                        asksToReverse ? reversedHintId : undefined
                      }
                    >
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        disabled={pending || aiLoading}
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
            )}

            {hasCurrencyConflict && (
              <Alert variant="destructive" ref={conflictAlertRef} tabIndex={-1}>
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  {headerConflict && (
                    <p>
                      {t("importer.configure.headerCurrencyConflict", {
                        column: headerConflict.column,
                        headerCurrency: listCurrencies(
                          headerConflict.currencies,
                        ),
                        currency: watchedCurrency,
                      })}
                    </p>
                  )}
                  {currencyConflicts.map((conflict) => (
                    <p key={conflict.symbol}>
                      {/* A code (`-12,50 EUR`) names itself alone (w1/583). */}
                      {conflict.currencies[0] === conflict.symbol
                        ? t("importer.configure.currencyCodeConflict", {
                            count: conflict.rows.length,
                            rows: listRows(conflict.rows),
                            code: conflict.symbol,
                            currency: watchedCurrency,
                          })
                        : t("importer.configure.currencyConflict", {
                            count: conflict.rows.length,
                            rows: listRows(conflict.rows),
                            symbol: conflict.symbol,
                            currencies: listCurrencies(conflict.currencies),
                            currency: watchedCurrency,
                          })}
                    </p>
                  ))}
                  <p>{t("importer.configure.currencyConflictRemedy")}</p>
                </AlertDescription>
              </Alert>
            )}

            <div>
              <h3 id={targetsHeadingId} className="text-sm font-medium mb-3">
                {t("importer.configure.assignTargetAccounts")}
              </h3>
              {duplicates.size > 0 && (
                <p
                  ref={duplicatesRef}
                  tabIndex={-1}
                  role="status"
                  className="text-sm text-muted-foreground"
                >
                  {t("importer.configure.duplicatesFound", {
                    count: duplicates.size,
                  })}
                </p>
              )}
              <AccountMappingTable
                duplicateIds={duplicates}
                uncheckedIds={checkMissed ? unsureIds : undefined}
                labelledBy={targetsHeadingId}
                control={form.control}
                ledgerId={ledgerId}
                onAICategorize={handleAICategorize}
                aiLoading={aiLoading}
                onAiReading={onAiReading}
                transactionCount={validRows.length}
                disabled={pending}
                accounts={accounts}
                availability={availability}
                reversed={reversed}
              />
            </div>

            {refusal && (
              <Alert
                variant={confirmed ? "default" : "destructive"}
                id={refusalId}
              >
                {confirmed ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  <AlertCircle className="h-4 w-4" />
                )}
                <AlertTitle className="line-clamp-none">
                  {t(
                    confirmed
                      ? "importer.configure.landedAfterAll"
                      : refusal.unanswered
                        ? "importer.configure.unconfirmedTitle"
                        : "importer.finish.failedTitle",
                  )}
                </AlertTitle>
                {!confirmed && (
                  <AlertDescription className="gap-3">
                    {/* The ledger names every row it refuses, of up to 1,000. */}
                    <p className="max-h-64 overflow-y-auto wrap-anywhere">
                      {refusal.message}
                    </p>
                    {refusal.allow && (
                      <>
                        <p>{t("importer.configure.importAnywayHint")}</p>
                        <SubmitAnywayButton
                          onAnswer={refusal.allow}
                          disabled={
                            pending ||
                            selectedCount === 0 ||
                            availability.refusedIds.size > 0
                          }
                        >
                          {t("importer.configure.importAnyway")}
                        </SubmitAnywayButton>
                      </>
                    )}
                  </AlertDescription>
                )}
              </Alert>
            )}

            {asksAboutUnchecked && (
              <Alert ref={uncheckedRef} tabIndex={-1}>
                <CopyCheck className="h-4 w-4" />
                <AlertTitle className="line-clamp-none">
                  {t("importer.configure.maybeInLedger", {
                    count: uncheckedCount,
                  })}
                </AlertTitle>
                <AlertDescription>
                  <p>
                    {t(
                      checkMissed
                        ? "importer.configure.notCheckedDescription"
                        : "importer.configure.stillOpenDescription",
                    )}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      className="h-auto min-h-8 shrink whitespace-normal"
                      loading={checking}
                      disabled={pending}
                      onClick={() =>
                        void runCheck(async () => {
                          await duplicates.unfinished?.finish();
                        })
                      }
                    >
                      {t("common.tryAgain")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-auto min-h-8 shrink whitespace-normal"
                      disabled={pending || availability.refusedIds.size > 0}
                      onClick={(event) => {
                        importsUnchecked.current = true;
                        event.currentTarget.form?.requestSubmit();
                      }}
                    >
                      {t("importer.configure.importAnyway")}
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>
            )}

            {/* A four-digit count doesn't fit one row at 390 px (w0/058). */}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={onBack}
                disabled={pending}
              >
                {t("importer.configure.back")}
              </Button>
              <Button
                ref={importButtonRef}
                className="ms-auto"
                type="submit"
                disabled={
                  selectedCount === 0 ||
                  pending ||
                  availability.refusedIds.size > 0
                }
                aria-describedby={refusal ? refusalId : undefined}
              >
                {pending
                  ? t("importer.configure.importing")
                  : t("importer.configure.importButton", {
                      count: selectedCount,
                    })}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>
    </Form>
  );
}
