import {
  LEDGER_FILTER_FIELDS,
  type LedgerFilterField,
  type LedgerSearchParams,
} from "@/common/providers/ledger-search-params-provider/context";

function focusRendered(element: HTMLElement | null | undefined): boolean {
  if (!element?.getClientRects().length) return false;
  element.focus({ preventScroll: true });
  return document.activeElement === element;
}

/** Focus the first filter in an open sheet or the header's visible control. */
export function focusLedgerFilter(controls?: HTMLElement | null): boolean {
  const inline =
    controls ??
    document.querySelector<HTMLElement>("[data-ledger-filters-inline]");
  const field =
    inline?.querySelector<HTMLInputElement>('input[role="combobox"]') ??
    inline?.querySelector<HTMLButtonElement>("button");
  if (focusRendered(field)) return true;
  return (
    !controls &&
    focusRendered(
      document.querySelector<HTMLElement>("[data-ledger-filters-trigger]"),
    )
  );
}

export function clearLedgerFilters(
  setSearchParams: (patch: Partial<LedgerSearchParams>) => void,
  fields: readonly LedgerFilterField[] = LEDGER_FILTER_FIELDS,
  controls?: HTMLElement | null,
): void {
  setSearchParams(Object.fromEntries(fields.map((field) => [field, ""])));
  focusLedgerFilter(controls);
}
