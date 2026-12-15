import * as z from "zod/mini";
import { createViewSearchSchema } from "@/common/lib/navigation/view-search";
import { reportConversionSearchSchema } from "../lib/report-conversion";

/** The account type order used by the table and the chart tabs. */
export const TRIAL_BALANCE_VIEWS = [
  "assets",
  "liabilities",
  "equity",
  "income",
  "expenses",
] as const;

export type TrialBalanceViewsView = (typeof TRIAL_BALANCE_VIEWS)[number];

export const DEFAULT_VIEW: TrialBalanceViewsView = "assets";

/**
 * The selected chart lives in the URL so it survives the ledger layout
 * replacing its Outlet on a shared account/filter/time change.
 */
export const viewSearchSchema = z.intersection(
  createViewSearchSchema(TRIAL_BALANCE_VIEWS),
  reportConversionSearchSchema,
);
