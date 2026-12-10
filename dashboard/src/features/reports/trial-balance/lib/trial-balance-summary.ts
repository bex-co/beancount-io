import type { HierarchyListNode } from "@/features/reports/balance-sheet/hierarchy-list-types";
import {
  formatNumber,
  fractionDigitsOf,
} from "@/common/lib/format/format-number";
import {
  invertDecimal,
  sumBalanceRecords,
} from "@/features/reports/export/model";
import { isZeroStatementAmount } from "@/features/reports/export/presentation";
import { boundConvertedCommodityAmount } from "../../lib/display-amount";

function rootBalance(node: HierarchyListNode): Record<string, unknown> {
  return (node.balanceChildren ?? node.balance ?? {}) as Record<
    string,
    unknown
  >;
}

/**
 * Per-unit sum of the trial-balance roots' signed accounting balances, plus
 * the server's netting lines — zero when debits equal credits. The
 * `inverted` flag only changes how credit rows are displayed; summing display
 * signs reported a balanced ledger as out by twice its credits (w4/267).
 * Valued at market or at cost the roots alone never net: a holding's
 * unrealized gain and a currency's translation are in the valuation
 * adjustment (w1/291), and the rounding the ledger's tolerance accepted is in
 * the rounding residual (w1/305), so correct books read as out of balance
 * without them.
 */
export function computeTrialBalanceReconciliation(
  hierarchyData: HierarchyListNode[],
  ...lines: Array<Record<string, unknown> | null | undefined>
): Record<string, string> {
  if (hierarchyData.length === 0) {
    return {};
  }
  return sumBalanceRecords([
    ...hierarchyData.map(rootBalance),
    ...lines.map((line) => line ?? {}),
  ]);
}

function printedBalance(
  balance: Record<string, unknown>,
  conversion: string | undefined,
  recordedPlaces: ReadonlyMap<string, number> | undefined,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(balance)
      .filter(([, value]) => value != null && value !== "")
      .map(([currency, value]) => {
        const amount = boundConvertedCommodityAmount(
          String(value),
          currency,
          conversion,
          recordedPlaces,
        );
        // Use the hierarchy's precision with ungrouped ASCII digits for sums.
        return [
          currency,
          formatNumber(
            amount,
            false,
            "en-US",
            currency,
            fractionDigitsOf(amount),
          ),
        ];
      }),
  );
}

/** Make a reconciled currency foot after each row is rounded for display. */
export function computeTrialBalanceDisplayLines(
  roots: HierarchyListNode[],
  valuation: Record<string, string> | null,
  rounding: Record<string, string> | null,
  conversion?: string,
  recordedPlaces?: ReadonlyMap<string, number>,
): { valuation: Record<string, string>; rounding: Record<string, string> } {
  // The server withholds the lines for units, incomplete conversion or ledger errors.
  if (valuation === null) return { valuation: {}, rounding: rounding ?? {} };

  const printed = (balance: Record<string, unknown>) =>
    printedBalance(balance, conversion, recordedPlaces);
  const shownValuation = printed(valuation);
  const shownRounding = printed(rounding ?? {});
  const rootTotals = sumBalanceRecords(
    roots.map((root) => printed(rootBalance(root))),
  );
  const totalsWithRounding = sumBalanceRecords([rootTotals, shownRounding]);
  const difference = computeTrialBalanceReconciliation(
    roots,
    valuation,
    rounding,
  );

  for (const [currency, exactDifference] of Object.entries(difference)) {
    if (!isZeroStatementAmount(exactDifference)) continue;
    const hasValuation = !isZeroStatementAmount(valuation[currency] ?? "0");
    const line = hasValuation ? shownValuation : shownRounding;
    const net =
      (hasValuation ? totalsWithRounding : rootTotals)[currency] ?? "0";
    if (isZeroStatementAmount(net)) delete line[currency];
    else line[currency] = invertDecimal(net);
  }
  return { valuation: shownValuation, rounding: shownRounding };
}

export function hasTrialBalanceReconciliationDifference(
  difference: Record<string, string>,
): boolean {
  return Object.values(difference).some(
    (value) => !isZeroStatementAmount(value),
  );
}
