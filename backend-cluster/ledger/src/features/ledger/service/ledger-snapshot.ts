import type { FileMap } from "@rustledger/wasm";
import {
  deriveReportAccounts,
  filterUsesSourceLocations,
  ledgerFiscalYearEnd,
  parseLedgerFiles,
  type FiscalYearEndOption,
  type LedgerSnapshot,
  type ReportAccounts,
} from "@/foundation/rustledger";

/**
 * Parse a loaded file map into the report snapshot every ledger service
 * reads: the directives plus the report roots and fiscal year end derived
 * from the raw entry-point source.
 *
 * The WASM does not surface `name_*` overrides, so `deriveReportAccounts`
 * recovers the real root names — honoring `option "name_assets" "Actif"`
 * instead of assuming the beancount defaults. `ledgerFiscalYearEnd` gives
 * Fava's `fiscal-year-end` (default `12-31`) as `MM-DD`, so `fyXXXX` and
 * fiscal-quarter `time` filters resolve to the ledger's real accounting
 * periods (w31-routine/326).
 *
 * Source locations are built when `filter` reads them or the caller asks
 * (`includeSourceDetails`), matching what each service asked its own copy
 * of this sequence for before they were unified here.
 */
export async function buildLedgerSnapshot(
  files: FileMap,
  entryPoint: string,
  repoPaths: readonly string[],
  filter?: string,
  includeSourceDetails = false,
): Promise<
  LedgerSnapshot & {
    reportAccounts: ReportAccounts;
    fiscalYearEnd: FiscalYearEndOption;
  }
> {
  const snapshot = await parseLedgerFiles(files, entryPoint, {
    repoPaths,
    ...((includeSourceDetails || filterUsesSourceLocations(filter)) && {
      includeSourceDetails: true,
    }),
  });
  const reportAccounts = deriveReportAccounts({
    source: files[entryPoint],
    operatingCurrencies: snapshot.options.operating_currencies ?? [],
  });
  const fiscalYearEnd = ledgerFiscalYearEnd(
    snapshot.directives,
    files,
    entryPoint,
  );
  return { ...snapshot, reportAccounts, fiscalYearEnd };
}
