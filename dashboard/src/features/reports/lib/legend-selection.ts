import { useMemo, useState } from "react";
import type { EChartsOption, LegendComponentOption } from "echarts";

/** Which units a chart's legend shows, by unit name. */
export type LegendSelection = Record<string, boolean>;

/**
 * The legend selection for these units: the reader's choice where it names
 * them, else the primary unit (or the first, without it) alone (w4/m51).
 *
 * - A unit the choice names keeps it; one it does not (newly present) starts
 *   hidden.
 * - A choice naming none of these units is from another context, and so is a
 *   choice whose visible units are all absent here (a conversion that leaves
 *   only USD): both get the default.
 * - A deliberate all-off choice stays all off.
 */
export function legendSelectionFor(
  units: string[],
  primary: string,
  chosen?: LegendSelection,
): LegendSelection {
  const fallback = Object.fromEntries(
    units.map((unit) => [unit, unit === primary]),
  );
  if (!units.includes(primary) && units.length > 0) fallback[units[0]] = true;
  if (!chosen || !units.some((unit) => unit in chosen)) return fallback;

  const selected = Object.fromEntries(
    units.map((unit) => [unit, chosen[unit] ?? false]),
  );
  const choseVisible = Object.values(chosen).some(Boolean);
  if (choseVisible && !units.some((unit) => selected[unit])) return fallback;
  return selected;
}

/** A chart's legend choice when an owner outlives the chart (w4/m51). */
export interface LegendSelectionProps {
  /**
   * The units the reader chose in the legend, held by a caller that outlives
   * this chart (a report whose pending read unmounts it). Without one, the
   * chart keeps the choice itself across its own data updates.
   */
  legendSelection?: LegendSelection;
  onLegendSelectionChange?: (selected: LegendSelection) => void;
}

/**
 * The controls and ECharts read the same selection. The hidden ECharts legend
 * still filters the plotted series while the reader changes units in the DOM.
 */
export function useLegendSelection(
  chartOption: EChartsOption,
  units: string[],
  primary: string,
  { legendSelection, onLegendSelectionChange }: LegendSelectionProps,
) {
  const [ownSelection, setOwnSelection] = useState<LegendSelection>();
  const chosen = onLegendSelectionChange ? legendSelection : ownSelection;
  const selected = useMemo(
    () => legendSelectionFor(units, primary, chosen),
    [units, primary, chosen],
  );
  const selectedOption = useMemo((): EChartsOption => {
    if (units.length === 0) return chartOption;
    return {
      ...chartOption,
      legend: {
        ...(chartOption.legend as LegendComponentOption),
        show: false,
        selectedMode: false,
        selected,
      },
    };
  }, [chartOption, selected, units.length]);

  const toggleUnit = (unit: string) => {
    const changeSelection = onLegendSelectionChange ?? setOwnSelection;
    changeSelection({ ...selected, [unit]: !selected[unit] });
  };

  return {
    chartOption: selectedOption,
    selected,
    toggleUnit,
  };
}
