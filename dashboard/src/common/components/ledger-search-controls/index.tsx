import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CalendarDays,
  ListFilter,
  WalletCards,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/common/components/ui/button.tsx";
import { Skeleton } from "@/common/components/ui/skeleton.tsx";
import { Alert, AlertDescription } from "@/common/components/ui/alert.tsx";
import { NetworkStatus } from "@apollo/client";
import { useQuery } from "@apollo/client/react";
import { cn } from "@/common/lib/utils/utils.ts";
import { GetLedgerAttributesDocument } from "@/graphql/definitions.ts";
import {
  LedgerSearchParamsContext,
  type LedgerSearchParams,
} from "@/common/providers/ledger-search-params-provider";
import {
  LEDGER_FILTER_FIELDS,
  type LedgerFilterField,
} from "@/common/providers/ledger-search-params-provider/context";
import {
  Combobox,
  type ComboboxOption,
} from "@/common/components/ui/combobox.tsx";
import {
  getIndentLevel,
  resolveAccountFilterDraft,
  serializePayeeFilter,
} from "./utils.ts";
import { generateAllAccountPaths } from "@/common/lib/utils/account-utils.ts";
import { useTranslations } from "@/common/hooks/use-translations.ts";
import { clearLedgerFilters } from "@/common/lib/ledger-search-params/clear";
import { foldAccountSearch } from "@/common/lib/beancount/account-search";
import { lowercaseSearchText } from "@/common/lib/lowercase-search-text";
import { AccountPath } from "@/common/components/account-name";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { useSuggestionsRetryFocus } from "@/common/components/ledger-comboboxes/use-suggestions-fallback";
import { useLedgerAccountRootOrder } from "@/common/hooks/use-ledger-account-root-order";

/** Keep each account beside its subtree even when matches use different spellings. */
function filterAccountSuggestions(options: ComboboxOption[], search: string) {
  const literal = lowercaseSearchText(search).normalize("NFC");
  const folded = foldAccountSearch(search);
  return options.filter(
    ({ value }) =>
      lowercaseSearchText(value).normalize("NFC").includes(literal) ||
      (folded !== "" && foldAccountSearch(value).includes(folded)),
  );
}

/**
 * A suggestion is either the literal text it offers, or a value plus the text
 * a reader would type to find it when the two differ.
 */
export type SearchControlItem = string | { value: string; searchText: string };

interface SearchControlComboboxProps {
  items: SearchControlItem[];
  foldSearch?: (text: string) => string;
  filterOptions?: ComponentProps<typeof Combobox>["filterOptions"];
  resolveDraftValue?: ComponentProps<typeof Combobox>["resolveDraftValue"];
  renderLabel?: (label: string) => ReactNode;
  selected: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  allowCustom?: boolean;
  hierarchical?: boolean;
  triggerOn?: "change" | "blur";
  deferBlur?: ComponentProps<typeof Combobox>["deferBlur"];
  /** `term` completes the word at the caret (see `Combobox`). */
  completion?: "field" | "term";
  "aria-describedby"?: string;
  /**
   * A leading glyph naming what the field filters by. With it the field also
   * takes a quiet filled look, so a row of empty filters in the header reads
   * as controls rather than as a form waiting to be filled in.
   */
  icon?: LucideIcon;
}

/**
 * SearchControlCombobox component - searchable combobox for searchParams
 */
export const SearchControlCombobox = ({
  items,
  foldSearch,
  filterOptions,
  resolveDraftValue,
  renderLabel,
  selected,
  onChange,
  placeholder,
  className,
  allowCustom = true,
  hierarchical = false,
  triggerOn = "change",
  deferBlur,
  completion,
  icon: Icon,
  "aria-describedby": describedBy,
}: SearchControlComboboxProps) => {
  const { t } = useTranslations();
  const defaultPlaceholder = placeholder || t("component.combobox.placeholder");
  // Convert items to ComboboxOption format
  const options: ComboboxOption[] = useMemo(() => {
    return items.map((item) => {
      const value = typeof item === "string" ? item : item.value;
      return {
        value,
        label: value,
        searchText: typeof item === "string" ? undefined : item.searchText,
        indent: hierarchical ? getIndentLevel(value) : 0,
      };
    });
  }, [items, hierarchical]);

  return (
    <div className={cn(Icon && "relative", className)}>
      {Icon && (
        <Icon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-4 -translate-y-1/2 text-muted-foreground"
        />
      )}
      <Combobox
        options={options}
        foldSearch={foldSearch}
        filterOptions={filterOptions}
        resolveDraftValue={resolveDraftValue}
        renderLabel={renderLabel}
        value={selected}
        onValueChange={onChange}
        placeholder={defaultPlaceholder}
        allowCustom={allowCustom}
        emptyText={t("component.combobox.noMatchesFound")}
        triggerOn={triggerOn}
        deferBlur={deferBlur}
        completion={completion}
        aria-describedby={describedBy}
        className={
          Icon
            ? // An edge that says "field" (3:1), not a grey patch.
              "border-input bg-background pl-8 shadow-none hover:bg-muted/40 focus-visible:bg-background"
            : undefined
        }
      />
    </div>
  );
};

export const LedgerSearchControls = ({
  ledgerId,
  pathname,
  layout = "inline",
  fields = LEDGER_FILTER_FIELDS,
}: {
  ledgerId: string;
  /** Enables one retry when the persistent header moves to another page. */
  pathname?: string;
  /** `stack` stacks the fields for narrow filter sheets. */
  layout?: "inline" | "stack";
  /** The filters the page takes; all three by default. */
  fields?: readonly LedgerFilterField[];
}) => {
  const { t } = useTranslations();
  const rootOrder = useLedgerAccountRootOrder(ledgerId);
  const { searchParams, setSearchParams } = useContext(
    LedgerSearchParamsContext,
  );
  const { data, error, loading, networkStatus, refetch } = useQuery(
    GetLedgerAttributesDocument,
    {
      variables: { ledgerId },
    },
  );
  const { pending, run } = usePendingAction();
  const busy = pending || loading || networkStatus === NetworkStatus.refetch;
  const [failedLedger, setFailedLedger] = useState<string | null>(null);
  if (error && failedLedger !== ledgerId) setFailedLedger(ledgerId);
  if (!error && !busy && failedLedger !== null) setFailedLedger(null);
  const failed = Boolean(error) || (busy && failedLedger === ledgerId);
  const retry = useCallback(() => {
    if (busy) return;
    void run(() =>
      refetch().then(
        () => true,
        () => false,
      ),
    );
  }, [busy, refetch, run]);

  const previousPage = useRef({
    ledgerId,
    pathname,
    failed: false,
    retried: false,
  });
  useEffect(() => {
    const previous = previousPage.current;
    const sameLedger = ledgerId === previous.ledgerId;
    const changedPage =
      pathname !== undefined && pathname !== previous.pathname;
    const retryOnNavigation =
      sameLedger &&
      changedPage &&
      previous.failed &&
      failed &&
      !previous.retried &&
      !busy;
    previousPage.current = {
      ledgerId,
      pathname,
      failed,
      retried: failed && sameLedger && (previous.retried || retryOnNavigation),
    };
    if (retryOnNavigation) retry();
  }, [ledgerId, pathname, failed, busy, retry]);

  const noticeId = useId();
  const controlsRef = useRef<HTMLDivElement>(null);
  const lastField = useRef<HTMLInputElement | null>(null);
  const { retryButton, rememberField } = useSuggestionsRetryFocus(
    failed,
    () => {
      const field = lastField.current;
      return field && controlsRef.current?.contains(field)
        ? field
        : (controlsRef.current?.querySelector<HTMLInputElement>(
            'input[role="combobox"]',
          ) ?? null);
    },
  );
  const pendingBlur = useRef<{
    input: HTMLInputElement;
    draft: string;
    commit: () => void;
    ledgerId: string;
    pathname: string | undefined;
  } | null>(null);
  const deferBlur: NonNullable<SearchControlComboboxProps["deferBlur"]> = (
    event,
    commit,
  ) => {
    if (!retryButton.current || event.relatedTarget !== retryButton.current)
      return false;
    const input = event.currentTarget;
    pendingBlur.current = {
      input,
      draft: input.value,
      commit,
      ledgerId,
      pathname,
    };
    return true;
  };
  const finishBlur = useCallback(
    (nextFocus: EventTarget | null) => {
      const pending = pendingBlur.current;
      pendingBlur.current = null;
      if (
        pending &&
        nextFocus !== pending.input &&
        pending.ledgerId === ledgerId &&
        pending.pathname === pathname &&
        controlsRef.current?.contains(pending.input) &&
        pending.input.value === pending.draft
      ) {
        pending.commit();
      }
    },
    [ledgerId, pathname],
  );
  // Recovery can remove the focused button without a blur event. Check where
  // focus landed after useSuggestionsRetryFocus had a chance to restore it.
  useLayoutEffect(() => {
    if (!failed) finishBlur(document.activeElement);
  }, [failed, finishBlur]);
  const describedBy = failed ? noticeId : undefined;

  // A same-ledger refresh (e.g. the cache eviction after a write) must not
  // replace already-rendered controls with Skeletons: that unmounts the
  // comboboxes and discards their uncommitted drafts (w4/1077). Retain the
  // last healthy suggestions for this ledger while it reloads.
  // React's store-from-previous-render pattern, keyed to this ledger.
  const [retained, setRetained] = useState<{
    ledgerId: string;
    data: typeof data;
  } | null>(null);
  if (data && (retained?.data !== data || retained.ledgerId !== ledgerId)) {
    setRetained({ ledgerId, data });
  }
  const shownData =
    data ?? (retained?.ledgerId === ledgerId ? retained.data : undefined);
  // Suggestions are optional; a failed read cannot expose retained or partial suggestions.
  const attributes = failed ? undefined : shownData?.getLedgerAttributes;
  const accounts = attributes?.accounts;
  const sortedAccounts = useMemo(
    () => generateAllAccountPaths(accounts ?? [], rootOrder),
    [accounts, rootOrder],
  );

  const handleFilterChange = (
    filterType: keyof LedgerSearchParams,
    value: string,
  ) => {
    setSearchParams({ [filterType]: value });
  };

  // Clear all clears what the page offers. A filter it does not offer stays
  // in the address for the pages that take it.
  const handleClearAll = () => {
    clearLedgerFilters(setSearchParams, fields, controlsRef.current);
  };

  const hasActiveFilters = fields.some((field) => searchParams[field] !== "");
  const isStack = layout === "stack";

  // Loading state (initial load only; a refresh keeps the controls above)
  if (busy && !shownData && !failed) {
    return (
      <div
        className={cn(
          isStack ? "flex w-full flex-col gap-3" : "flex items-center gap-2",
        )}
      >
        {/* As wide as the fields that replace them (236px each inline), so
            the header's controls do not move when the fields arrive. */}
        {fields.map((field) => (
          <Skeleton
            key={field}
            className={cn("h-9", isStack ? "w-full" : "w-[14.75rem]")}
          />
        ))}
      </div>
    );
  }

  // No data state
  if (!shownData?.getLedgerAttributes && !failed) {
    return null;
  }

  const { tags = [], years = [], links = [], payees = [] } = attributes ?? {};

  const fql_filter_suggestions: SearchControlItem[] = [
    ...tags.map((tag) => `#${tag}`),
    ...links.map((link) => `^${link}`),
    // The suggestion offers the escaped FQL expression, but a reader looks for
    // the payee as it is printed in their journal, punctuation and all.
    ...payees.map((payee) => ({
      value: serializePayeeFilter(payee),
      searchText: payee,
    })),
  ];

  const comboboxClass = isStack ? "w-full min-w-0" : undefined;

  const controls = (
    <div
      className={cn(
        isStack ? "flex w-full flex-col gap-3" : "flex items-center gap-3",
      )}
    >
      {hasActiveFilters && (
        <Button
          variant="ghost"
          size="sm"
          onClick={handleClearAll}
          className={cn(
            "h-9 px-2 text-muted-foreground hover:text-foreground",
            isStack && "self-start",
          )}
        >
          <XIcon className="h-3 w-3 mr-1" />
          {t("component.searchControls.clearAll")}
        </Button>
      )}

      <div
        className={cn(
          isStack ? "flex w-full flex-col gap-3" : "flex items-center gap-2",
        )}
      >
        {fields.includes("time") && (
          <SearchControlCombobox
            items={years}
            selected={searchParams.time}
            onChange={(value) => handleFilterChange("time", value)}
            placeholder={t("component.searchControls.time")}
            className={cn(comboboxClass, !isStack && "min-w-[160px]")}
            icon={CalendarDays}
            allowCustom={true}
            hierarchical={false}
            triggerOn="blur"
            deferBlur={deferBlur}
            aria-describedby={describedBy}
          />
        )}

        {fields.includes("account") && (
          <SearchControlCombobox
            items={sortedAccounts}
            filterOptions={filterAccountSuggestions}
            resolveDraftValue={resolveAccountFilterDraft}
            renderLabel={(account) => (
              <span className="min-w-0 text-start wrap-anywhere">
                <AccountPath account={account} />
              </span>
            )}
            selected={searchParams.account}
            onChange={(value) => handleFilterChange("account", value)}
            placeholder={t("component.searchControls.account")}
            className={cn(comboboxClass, !isStack && "min-w-[180px]")}
            icon={WalletCards}
            allowCustom={true}
            hierarchical={true}
            triggerOn="blur"
            deferBlur={deferBlur}
            aria-describedby={describedBy}
          />
        )}

        {fields.includes("filter") && (
          <SearchControlCombobox
            items={fql_filter_suggestions}
            selected={searchParams.filter}
            onChange={(value) => handleFilterChange("filter", value)}
            placeholder={t("component.searchControls.filterByTagPayee")}
            className={cn(comboboxClass, !isStack && "min-w-[180px]")}
            icon={ListFilter}
            allowCustom={true}
            hierarchical={false}
            triggerOn="blur"
            deferBlur={deferBlur}
            aria-describedby={describedBy}
            // Filter terms compose (`#trip payee:"…"`): suggestions complete
            // the term at the caret, so a second term gets them too.
            completion="term"
          />
        )}
      </div>
    </div>
  );

  return (
    <div
      ref={controlsRef}
      className={cn("flex flex-col", isStack ? "w-full gap-3" : "gap-1")}
      onFocusCapture={(event) => {
        if (
          event.target instanceof HTMLInputElement &&
          event.target.getAttribute("role") === "combobox"
        ) {
          lastField.current = event.target;
        }
      }}
    >
      {failed && (
        <Alert className="w-auto border-0 bg-transparent p-0">
          <AlertDescription className="flex flex-wrap items-center gap-x-2 text-xs leading-4">
            <span id={noticeId}>
              {t("component.searchControls.failedToLoad")}
            </span>
            <Button
              ref={retryButton}
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0 text-xs"
              aria-disabled={busy || undefined}
              aria-busy={busy || undefined}
              onBlur={(event) => finishBlur(event.relatedTarget)}
              onMouseDown={(event) => {
                if (document.activeElement === lastField.current)
                  event.preventDefault();
              }}
              onClick={() => {
                if (busy) return;
                rememberField();
                retry();
              }}
            >
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {controls}
    </div>
  );
};
