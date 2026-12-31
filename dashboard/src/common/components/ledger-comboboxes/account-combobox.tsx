import { useQuery } from "@apollo/client/react";
import { useMemo, type Ref } from "react";
import {
  Combobox,
  type ComboboxFieldProps,
  type ComboboxOption,
} from "@/common/components/ui/combobox";
import { Skeleton } from "@/common/components/ui/skeleton";
import {
  GetLedgerAccountDirectivesDocument,
  GetLedgerAccountsDocument,
  type GetLedgerAccountsQuery,
  type GetLedgerAccountsQueryVariables,
} from "@/graphql/definitions";
import { useTranslations } from "@/common/hooks/use-translations";
import { scoreAccountCompletion } from "@/common/lib/beancount/account-search";
import {
  accountAvailabilityOnDate,
  opensOn,
} from "@/common/lib/beancount/account-availability";
import { sortAccountPaths } from "@/common/lib/utils/account-utils";
import { useLedgerAccountRootOrder } from "@/common/hooks/use-ledger-account-root-order";
import { openAccountsVariables } from "./open-accounts";
import { useSuggestionsFallback } from "./use-suggestions-fallback";

function filterAccountOptions(options: ComboboxOption[], search: string) {
  const score = scoreAccountCompletion(search);
  return options
    .map((option) => ({ option, score: score(option.value) }))
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((match) => match.option);
}

interface AccountComboboxProps extends ComboboxFieldProps {
  /** The input, which is not there until the accounts were read once. */
  ref?: Ref<HTMLInputElement>;
  ledgerId: string;
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** See `Combobox`: off where the form focuses the field itself. */
  openOnFocus?: boolean;
  /** The entry's yyyy-MM-dd day, when the field belongs to a dated entry. */
  date?: string | null;
  /**
   * The ledger's root names to list, under the names the ledger itself uses
   * (`option "name_assets"`). An account is listed when it is a root or sits
   * beneath one; `IncomeTax` is not under `Income`, the same rule as
   * `isUnderAccountRoot`.
   */
  filterRoots?: readonly string[];
}

/** Searches accounts available on the entry date or the ledger's open accounts. */
export function AccountCombobox({
  ledgerId,
  value,
  onValueChange,
  placeholder,
  disabled = false,
  className,
  date,
  filterRoots,
  ...fieldProps
}: AccountComboboxProps) {
  const { t } = useTranslations();
  const defaultPlaceholder = placeholder || t("journal.selectAccount");
  const rootOrder = useLedgerAccountRootOrder(ledgerId);

  const openAccounts = useQuery<
    GetLedgerAccountsQuery,
    GetLedgerAccountsQueryVariables
  >(GetLedgerAccountsDocument, {
    variables: openAccountsVariables(ledgerId),
    skip: !ledgerId || Boolean(date),
    notifyOnNetworkStatusChange: true,
  });
  const datedAccounts = useQuery(GetLedgerAccountDirectivesDocument, {
    variables: { ledgerId },
    skip: !ledgerId || !date,
    fetchPolicy: "cache-first",
    notifyOnNetworkStatusChange: true,
  });
  const directory = datedAccounts.data?.getLedgerAccountDirectives;
  const openNames = openAccounts.data?.getLedgerAccounts;

  // Convert accounts to ComboboxOption format, optionally filtering by root
  const options: ComboboxOption[] = useMemo(() => {
    const names = date
      ? directory &&
        [...opensOn(directory, date).values()]
          .filter(
            (item) => accountAvailabilityOnDate(item, date).kind === "open",
          )
          .map((item) => item.account)
      : openNames;
    if (!names) return [];

    const accounts = filterRoots
      ? names.filter((a) =>
          filterRoots.some((root) => a === root || a.startsWith(`${root}:`)),
        )
      : names;

    return sortAccountPaths(accounts, rootOrder).map((account) => ({
      value: account,
      label: account,
    }));
  }, [date, directory, openNames, filterRoots, rootOrder]);

  const fallback = useSuggestionsFallback(
    date ? datedAccounts : openAccounts,
    Boolean(date ? directory : openNames),
    fieldProps["aria-describedby"],
  );

  if (fallback.initialLoading) {
    return <Skeleton className="h-10 w-full" />;
  }

  return (
    <Combobox
      options={fallback.failed ? [] : options}
      filterOptions={filterAccountOptions}
      autoSelect
      value={value}
      onValueChange={onValueChange}
      placeholder={defaultPlaceholder}
      allowCustom={true}
      emptyText={t("component.accountCombobox.noAccountsFound")}
      disabled={disabled}
      className={className}
      {...fieldProps}
      aria-describedby={fallback.describedBy}
      notice={fallback.notice}
    />
  );
}
