import { Amount } from "@/common/components/amount";
import { useEffect, useId, useRef, useState, useMemo } from "react";
import {
  useFieldArray,
  Control,
  useWatch,
  useFormContext,
} from "react-hook-form";
import { Search, Filter, AlertCircle, Sparkles, Loader2 } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/common/components/ui/table";
import {
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from "@/common/components/ui/form";
import { Input } from "@/common/components/ui/input";
import { TransactionFilterStatus } from "@/common/components/transaction-filter-status";
import { Checkbox } from "@/common/components/ui/checkbox";
import { Button } from "@/common/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/common/components/ui/select";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { cn } from "@/common/lib/utils/utils";
import { useReturnedFocus } from "@/common/hooks/use-returned-focus";
import { useTranslations } from "@/common/hooks/use-translations";
import { useStaysOnPage } from "@/common/lib/router/leave-question";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { AccountCombobox } from "@/common/components/ledger-comboboxes";
import { AccountAvailabilityNotice } from "@/common/components/account-availability-notice";
import { AccountCurrencyNotice } from "@/common/components/account-currency-notice";
import { refusesCurrency } from "@/common/lib/beancount/account-currency";
import { negateDecimalNumber } from "@/common/lib/beancount/decimal-number";
import type { AccountAvailabilityCheck } from "@/common/hooks/use-account-availability";
import { toast } from "sonner";
import { formatImportDateForDisplay } from "../../../utils/format-import-date";
import type { ImportAccountAvailability } from "../../../lib/import-account-availability";
import type { ImportConfigFormValues } from "../../../lib/import-config-draft";
import { clampPage, ROWS_PER_PAGE } from "../../../lib/row-pages";
import { RowPagination } from "../../row-pagination";

interface AccountMappingTableProps {
  control: Control<ImportConfigFormValues>;
  ledgerId: string;
  /** Resolves with the number of target accounts its suggestions filled. */
  onAICategorize?: () => Promise<number>;
  aiLoading?: boolean;
  /** Told when AI Fill begins, and when it has ended or the table is gone. */
  onAiReading?: (reading: boolean) => void;
  transactionCount?: number;
  /** Fired after a local draft edit so the wizard can persist configure state. */
  onDraftChange?: () => void;
  /** Freezes selection, targets and AI Fill while the import is pending. */
  disabled?: boolean;
  /** The id of the visible heading that names the table (w4/319). */
  labelledBy?: string;
  /** Rows the ledger already holds (w2/122). */
  duplicateIds?: ReadonlySet<string>;
  /** Rows of which the ledger did not say whether it has them (w31-routine/782). */
  uncheckedIds?: ReadonlySet<string>;
  /** Whether the ledger can post to each account on a given day (w5/1277). */
  accounts?: AccountAvailabilityCheck;
  /** The selected rows it would refuse, and when a new name would open. */
  availability?: ImportAccountAvailability;
  /** Every amount is booked with the opposite of the file's sign (w32/003). */
  reversed?: boolean;
}

type AmountFilter = "all" | "positive" | "negative";

export function AccountMappingTable({
  control,
  ledgerId,
  onAICategorize,
  aiLoading = false,
  onAiReading,
  transactionCount = 0,
  onDraftChange,
  disabled = false,
  labelledBy,
  duplicateIds,
  uncheckedIds,
  accounts,
  availability,
  reversed = false,
}: AccountMappingTableProps) {
  const { t, i18n } = useTranslations();
  const formatError = useErrorMessage();
  const { setValue } = useFormContext<ImportConfigFormValues>();
  const { fields } = useFieldArray({
    control,
    name: "transactions",
  });

  const [searchQuery, setSearchQuery] = useState("");
  const [amountFilter, setAmountFilter] = useState<AmountFilter>("all");
  // One page of the filtered rows is mounted (w5/1532); a new filter starts
  // at its first page.
  const [page, setPage] = useState(0);
  const tableRef = useRef<HTMLDivElement>(null);
  const [isAILoading, setIsAILoading] = useState(false);

  const loading = isAILoading || aiLoading;
  useEffect(() => {
    if (!loading) return;
    onAiReading?.(true);
    return () => onAiReading?.(false);
  }, [loading, onAiReading]);
  const aiFillButton = useRef<HTMLButtonElement>(null);
  useReturnedFocus(aiFillButton, loading);

  // Async feedback belongs to the live attempt: leaving, or Back to Preview,
  // aborts the lazy query, and that deliberate cancellation must not surface
  // as a failure toast (w4/1074).
  const staysOnPage = useStaysOnPage();

  const handleAICategorize = async () => {
    if (!onAICategorize) return;

    const stays = staysOnPage();
    setIsAILoading(true);
    try {
      const applied = await onAICategorize();
      if (!(await stays())) return;
      // Only suggestions confident enough to fill a target count; a
      // completed request that filled nothing says so (w4/324).
      toast.success(t("importer.accountMapping.aiSuccess"), {
        description:
          applied > 0
            ? t("importer.accountMapping.aiSuccessDescription", {
                count: applied,
              })
            : t("importer.accountMapping.aiNoneApplied"),
      });
    } catch (err) {
      if (!(await stays())) return;
      toast.error(t("importer.accountMapping.aiFailed"), {
        description: formatError(err),
      });
    } finally {
      setIsAILoading(false);
    }
  };

  // Watch all transactions to get live updates
  const watchedTransactions = useWatch({
    control,
    name: "transactions",
  });

  const transactions = useMemo(
    () => watchedTransactions || [],
    [watchedTransactions],
  );

  // Every row posts its target in the import's Currency; a target whose
  // `open` refuses it is said on the row before Import (w5/1563).
  const currency = useWatch({ control, name: "defaultCurrency" }) ?? "";
  const currencyNoticeId = useId();

  // Filter transactions based on search and amount filter
  const filteredIndices = useMemo(() => {
    return fields
      .map((_, index) => index)
      .filter((index) => {
        const txn = transactions[index];
        if (!txn) return false;

        // Search filter
        const matchesSearch =
          !searchQuery ||
          txn.description?.toLowerCase().includes(searchQuery.toLowerCase()) ||
          txn.payee?.toLowerCase().includes(searchQuery.toLowerCase());

        // Amount filter
        const amount = reversed ? -txn.amount : txn.amount;
        const matchesAmount =
          amountFilter === "all" ||
          (amountFilter === "positive" && amount >= 0) ||
          (amountFilter === "negative" && amount < 0);

        return matchesSearch && matchesAmount;
      });
  }, [fields, searchQuery, amountFilter, transactions, reversed]);

  // Calculate stats
  const filteredCount = filteredIndices.length;
  const shownPage = clampPage(page, filteredCount);
  const pageIndices = filteredIndices.slice(
    shownPage * ROWS_PER_PAGE,
    (shownPage + 1) * ROWS_PER_PAGE,
  );
  const missingAccountCount = transactions.filter(
    (txn) =>
      txn?.selected && (!txn.targetAccount || txn.targetAccount.length === 0),
  ).length;
  const unavailableAccountCount = availability?.refusedIds.size ?? 0;

  // Toggle all visible rows without remounting field-array identities.
  // One aggregate update: per-row setValue clones the whole form value on
  // every call, making a bulk toggle quadratic in the row count (w4/1072).
  const handleToggleAll = () => {
    const shouldSelectAll = filteredIndices.some(
      (index) => !transactions[index]?.selected,
    );
    const visible = new Set(filteredIndices);
    setValue(
      "transactions",
      transactions.map((txn, index) =>
        txn && visible.has(index) ? { ...txn, selected: shouldSelectAll } : txn,
      ),
      { shouldDirty: true, shouldTouch: true },
    );
    onDraftChange?.();
  };

  // Toggle individual row via a scalar field update so the checkbox keeps focus.
  const handleToggleRow = (index: number) => {
    const txn = transactions[index];
    if (txn) {
      setValue(`transactions.${index}.selected`, !txn.selected, {
        shouldDirty: true,
        shouldTouch: true,
      });
      onDraftChange?.();
    }
  };

  // Check if all visible rows are selected
  const allVisibleSelected =
    filteredIndices.length > 0 &&
    filteredIndices.every((index) => transactions[index]?.selected);
  const someVisibleSelected =
    filteredIndices.some((index) => transactions[index]?.selected) &&
    !allVisibleSelected;

  return (
    <div className="space-y-4">
      {/* Filters. They wrap rather than clip the selected amount filter: a
          fixed width cut "Zero or positive" and longer translations short
          (w4/1042). */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-48 flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            type="search"
            aria-label={t("importer.accountMapping.searchPlaceholder")}
            placeholder={t("importer.accountMapping.searchPlaceholder")}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(0);
            }}
            className="pl-9"
          />
        </div>

        <Select
          value={amountFilter}
          onValueChange={(value) => {
            setAmountFilter(value as AmountFilter);
            setPage(0);
          }}
        >
          {/* The selected value is not the control's purpose (w4/319). */}
          <SelectTrigger
            className="min-w-48 max-w-full"
            aria-label={t("importer.accountMapping.filterByAmount")}
          >
            <Filter className="h-4 w-4 mr-2" />
            <SelectValue
              placeholder={t("importer.accountMapping.filterByAmount")}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">
              {t("importer.accountMapping.allAmounts")}
            </SelectItem>
            <SelectItem value="positive">
              {t("importer.accountMapping.positiveOnly")}
            </SelectItem>
            <SelectItem value="negative">
              {t("importer.accountMapping.negativeOnly")}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <TransactionFilterStatus
        shown={filteredCount}
        total={fields.length}
        emptyMessage={
          searchQuery || amountFilter !== "all"
            ? t("importer.accountMapping.noMatch")
            : undefined
        }
      />

      {/* Table */}
      <div ref={tableRef} className="rounded-md border scroll-mt-4">
        <Table className="min-w-[960px]" aria-labelledby={labelledBy}>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12.5">
                <Checkbox
                  // Radix renders aria-checked="mixed" for "indeterminate", so
                  // a partial selection is announced instead of only dimmed.
                  checked={
                    allVisibleSelected
                      ? true
                      : someVisibleSelected
                        ? "indeterminate"
                        : false
                  }
                  onCheckedChange={handleToggleAll}
                  disabled={disabled || filteredCount === 0}
                  aria-label={t("importer.accountMapping.selectAll")}
                />
              </TableHead>
              <TableHead className="w-15">
                {t("importer.preview.row")}
              </TableHead>
              <TableHead className="w-30">
                {t("importer.preview.date")}
              </TableHead>
              <TableHead className="w-37.5">
                {t("importer.preview.payee")}
              </TableHead>
              <TableHead>{t("importer.preview.description_column")}</TableHead>
              <TableHead className="w-30 text-end">
                {t("importer.preview.amount")}
              </TableHead>
              <TableHead className="w-75">
                <div className="flex items-center justify-between gap-2">
                  <span>{t("importer.accountMapping.targetAccount")}</span>
                  {onAICategorize && (
                    <Button
                      ref={aiFillButton}
                      onClick={handleAICategorize}
                      disabled={disabled || loading || transactionCount === 0}
                      variant="ghost"
                      size="sm"
                      type="button"
                      className="h-7 px-2 gap-1.5 text-xs font-normal hover:bg-primary/10 hover:text-primary"
                    >
                      {loading ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          {t("importer.accountMapping.categorizing")}
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          {t("importer.accountMapping.aiFill")}
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredCount === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className="text-center text-muted-foreground py-8"
                >
                  {searchQuery || amountFilter !== "all"
                    ? t("importer.accountMapping.noMatch")
                    : t("importer.accountMapping.noConfigure")}
                </TableCell>
              </TableRow>
            ) : (
              pageIndices.map((index) => {
                const field = fields[index];
                const txn = transactions[index];
                if (!txn) return null;

                const isMissingAccount =
                  txn.selected &&
                  (!txn.targetAccount || txn.targetAccount.length === 0);
                const targetRefused =
                  txn.selected &&
                  !!accounts?.blocks([txn.targetAccount], txn.date);
                const targetCurrencies =
                  accounts?.currencies(txn.targetAccount) ?? [];
                const targetCurrencyRefused =
                  txn.selected && refusesCurrency(targetCurrencies, currency);
                const targetCurrencyNoticeId = `${currencyNoticeId}-${field.id}`;

                return (
                  <TableRow
                    key={field.id}
                    className={cn(!txn.selected && "opacity-50 bg-muted/30")}
                  >
                    <TableCell>
                      <Checkbox
                        checked={txn.selected}
                        onCheckedChange={() => handleToggleRow(index)}
                        disabled={disabled}
                        aria-label={`${t("importer.accountMapping.selectTransaction")} ${index + 1}`}
                      />
                    </TableCell>
                    <TableCell className="font-medium text-muted-foreground">
                      {txn.rowIndex + 1}
                    </TableCell>
                    <TableCell className="text-sm">
                      {txn.date
                        ? formatImportDateForDisplay(txn.date, i18n.language)
                        : ""}
                    </TableCell>
                    <TableCell className="text-sm">
                      {txn.payee || ""}
                      {(duplicateIds?.has(txn.id) ||
                        uncheckedIds?.has(txn.id)) && (
                        <span className="mt-0.5 block text-xs font-medium text-muted-foreground">
                          {duplicateIds?.has(txn.id)
                            ? t("importer.configure.alreadyInLedger", {
                                date: formatImportDateForDisplay(
                                  txn.date,
                                  i18n.language,
                                ),
                              })
                            : t("importer.configure.notChecked")}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">
                      {txn.description || ""}
                    </TableCell>
                    <TableCell className="text-sm text-end font-medium">
                      {/* Sign before digits on a right-to-left page (w4/1047). */}
                      <Amount>
                        {reversed
                          ? negateDecimalNumber(txn.amountDecimal)
                          : txn.amountDecimal}
                      </Amount>
                    </TableCell>
                    <TableCell>
                      <FormField
                        control={control}
                        name={`transactions.${index}.targetAccount`}
                        rules={{
                          validate: (value) => {
                            // Only validate if the row is selected
                            if (
                              txn.selected &&
                              (!value || value.length === 0)
                            ) {
                              return t(
                                "importer.accountMapping.requiredForSelected",
                              );
                            }
                            return true;
                          },
                        }}
                        render={({ field, fieldState }) => (
                          <FormItem>
                            <FormControl
                              aria-describedby={
                                targetCurrencyRefused
                                  ? targetCurrencyNoticeId
                                  : undefined
                              }
                            >
                              <AccountCombobox
                                ledgerId={ledgerId}
                                value={field.value}
                                onValueChange={field.onChange}
                                placeholder={t(
                                  "importer.accountMapping.selectAccountPlaceholder",
                                )}
                                disabled={disabled || !txn.selected}
                                aria-invalid={
                                  !!fieldState.error || targetRefused
                                }
                                className={cn(
                                  (isMissingAccount || targetRefused) &&
                                    "border-destructive ring-destructive",
                                )}
                              />
                            </FormControl>
                            {fieldState.error && txn.selected && (
                              <FormMessage />
                            )}
                            {accounts && txn.selected && (
                              <AccountAvailabilityNotice
                                check={accounts}
                                account={txn.targetAccount}
                                day={txn.date}
                                openOn={availability?.openOn.get(
                                  txn.targetAccount.trim(),
                                )}
                                disabled={disabled}
                              />
                            )}
                            {targetCurrencyRefused && (
                              <AccountCurrencyNotice
                                id={targetCurrencyNoticeId}
                                account={txn.targetAccount}
                                allowed={targetCurrencies}
                                currency={currency}
                              />
                            )}
                          </FormItem>
                        )}
                      />
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
      <RowPagination
        total={filteredCount}
        page={shownPage}
        onPageChange={setPage}
        pageStartRef={tableRef}
      />

      {/* Validation Alert */}
      {(missingAccountCount > 0 || unavailableAccountCount > 0) && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            {missingAccountCount > 0 && (
              <p>
                {t("importer.accountMapping.missingAccountAlert", {
                  count: missingAccountCount,
                })}
              </p>
            )}
            {unavailableAccountCount > 0 && (
              <p>
                {t("importer.accountMapping.unavailableAccountAlert", {
                  count: unavailableAccountCount,
                })}
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
