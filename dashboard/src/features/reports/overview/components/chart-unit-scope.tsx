import { useTranslations } from "@/common/hooks/use-translations";
import { omittedUnits } from "../lib/unit-amounts";

/**
 * Names the units a chart is not showing.
 *
 * Renders nothing when the chart already accounts for every unit, so a
 * single-currency ledger sees no note at all. A chart that had to draw in a
 * unit other than the page's `preferred` one names it even then, since the
 * reader would otherwise take its tiles for the page's currency (w5/1286).
 */
export function ChartUnitScope({
  unit,
  units,
  preferred,
}: {
  unit: string | null;
  units: string[];
  preferred?: string;
}) {
  const { t } = useTranslations();
  const omitted = omittedUnits(units, unit);
  if (!unit) return null;
  if (omitted.length === 0 && (!preferred || unit === preferred)) return null;

  return (
    <p className="mt-2 text-xs text-muted-foreground">
      {omitted.length === 0
        ? t("page.overview.chartUnitShown", { unit })
        : t("page.overview.chartUnitScope", {
            unit,
            others: omitted.join(", "),
          })}
    </p>
  );
}
