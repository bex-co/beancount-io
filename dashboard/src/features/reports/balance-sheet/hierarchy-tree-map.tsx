import { useMemo } from "react";
import { ReactECharts } from "@/common/components/react-echarts";
import type {
  EChartsOption,
  TooltipComponentFormatterCallback,
  TooltipComponentFormatterCallbackParams,
} from "echarts";
import type { SerializableTreeNode } from "@/graphql/definitions";
import { getTreeMapColors } from "@/common/lib/chart/color";
import { escapeTooltipText } from "@/common/lib/chart/tooltip";
import { useIsDarkTheme } from "@/common/providers/theme-provider";
import { useFormatNumber } from "@/common/hooks/use-format-number";
import { useFormatPercent } from "@/common/hooks/use-format-percent";
import { fractionDigitsOf } from "@/common/lib/format/format-number";
import {
  negateDecimalNumber,
  sumDecimalNumbers,
} from "@/common/lib/beancount/decimal-number";
import { ChartUnitScope } from "../overview/components/chart-unit-scope";
import { toExactAmount } from "../overview/lib/unit-amounts";
import { buildDistributionData } from "../overview/lib/overview-utils";

interface HierarchyTreeMapProps {
  data: SerializableTreeNode;
  title: string;
  className?: string;
  inverse?: boolean;
  currency?: string;
}

/**
 * One tile, or a group of tiles. `value` is the tile's size: the amount in the
 * chart's sign, never negative, since ECharts draws a negative size as 0 and a
 * section whose net had the other sign drew nothing (w5/1283). `amount` is the
 * signed decimal the tooltip shows, exactly as the ledger holds it.
 */
interface TreeMapData {
  name: string;
  value: number;
  amount: string;
  children?: TreeMapData[];
  itemStyle: {
    color: string;
  };
}

const styles = { height: "250px", width: "100%" };

const childNodes = (node: SerializableTreeNode): SerializableTreeNode[] =>
  Array.isArray(node.children)
    ? (node.children as unknown as SerializableTreeNode[])
    : [];

/** A balance's exact amount in `unit`, as the chart shows it. */
function shownAmount(
  balance: Record<string, unknown> | null | undefined,
  unit: string,
  inverse: boolean,
): string {
  const exact = toExactAmount(balance?.[unit]) ?? "0";
  return inverse ? negateDecimalNumber(exact) : exact;
}

/**
 * Hierarchy Tree Map Component
 * Displays hierarchical data as a tree map visualization
 */
export function HierarchyTreeMap({
  data: initialData,
  title,
  className,
  inverse = false,
  currency = "USD",
}: HierarchyTreeMapProps) {
  const isDarkTheme = useIsDarkTheme();
  const formatNum = useFormatNumber();
  const formatPercent = useFormatPercent();

  // One unit per chart, chosen from the units the section's accounts hold:
  // the page's currency when any account holds it, otherwise one the section
  // does hold, so a section with no money in the page's currency still draws
  // (w5/1286). Units are never added together.
  //
  // As in Fava, the chart then takes one sign, the section's net as shown
  // (after `inverse`, `+` when it nets to 0), and draws the accounts whose own
  // balance has it; the table still lists the others. Sharing the net's sign
  // means there is always something to draw.
  const { unit, units, sign } = useMemo(() => {
    const { unit, units, items } = buildDistributionData(
      initialData,
      inverse,
      currency,
    );
    const net = sumDecimalNumbers(items.map((item) => item.exact));
    return { unit, units, sign: Number(net) < 0 ? -1 : 1 };
  }, [initialData, inverse, currency]);

  const chartOption = useMemo((): EChartsOption => {
    if (!initialData || !unit) {
      return {
        series: [],
      };
    }

    // Get color palette (HCL colors for perceptual uniformity, theme-aware)
    const treeMapColors = getTreeMapColors(isDarkTheme);
    const gapColor = isDarkTheme ? "#18181b" : "#ffffff";
    const labelColor = isDarkTheme ? "#f4f4f5" : "#18181b";

    // Track account-to-color assignments (like D3's scaleOrdinal)
    const accountColorMap = new Map<string, string>();
    let colorIndex = 0;

    // Helper to get or assign a color for an account (like D3 scaleOrdinal)
    const getOrAssignColor = (accountName: string): string => {
      if (!accountColorMap.has(accountName)) {
        accountColorMap.set(
          accountName,
          treeMapColors[colorIndex % treeMapColors.length],
        );
        colorIndex++;
      }
      return accountColorMap.get(accountName)!;
    };

    // Fava's color assignment strategy:
    // - Depth 1 nodes: use their own account name for color lookup
    // - Deeper nodes: use parent's account name (inherit parent color)
    const getAccountColor = (
      accountName: string,
      depth: number,
      parentAccount?: string,
    ): string => {
      if (depth === 1 || !parentAccount) {
        // Depth 1: assign unique color based on own account name
        return getOrAssignColor(accountName);
      }
      // Deeper levels: use parent's account name (inherit parent color)
      return getOrAssignColor(parentAccount);
    };

    // Each account is sized by its own balance, so a balance counts once
    // however deep it sits. A group is as large as the tiles inside it, and
    // money posted to a parent gets a tile of its own beside its children's,
    // where their tiles filled its whole area (w5/1284).
    const convertToTreeMapData = (
      node: SerializableTreeNode,
      depth = 0,
      parentAccount?: string,
    ): TreeMapData | null => {
      const children = childNodes(node).flatMap(
        (child) => convertToTreeMapData(child, depth + 1, node.account) ?? [],
      );
      const own = shownAmount(node.balance, unit, inverse);
      const ownSize = Math.max(0, sign * Number(own));
      const color = getAccountColor(node.account, depth, parentAccount);
      const ownTile = (tileColor: string): TreeMapData => ({
        name: node.account,
        value: ownSize,
        amount: own,
        itemStyle: { color: tileColor },
      });

      if (children.length === 0) {
        return ownSize > 0 ? ownTile(color) : null;
      }
      if (ownSize > 0) {
        // In its children's color, as one of them.
        children.push(ownTile(getOrAssignColor(node.account)));
      }
      return {
        name: node.account,
        value: children.reduce((sum, child) => sum + child.value, 0),
        // A group's tooltip keeps its net from the table.
        amount: shownAmount(node.balanceChildren, unit, inverse),
        children,
        itemStyle: { color },
      };
    };

    const treeMapData = convertToTreeMapData(initialData);

    if (!treeMapData) {
      return {
        series: [],
      };
    }

    // Shares are of what the chart draws, so the tiles add up to 100%.
    const totalValue = treeMapData.value;

    return {
      backgroundColor: "transparent",
      title: {
        text: title,
        left: "center",
        top: "2%",
        textStyle: {
          fontSize: 18,
          fontWeight: "bold",
          color: "var(--foreground)",
        },
      },
      tooltip: {
        trigger: "item",
        formatter: ((params: TooltipComponentFormatterCallbackParams) => {
          if (Array.isArray(params)) {
            return "";
          }
          const { name, value } = params;
          const size = typeof value === "number" ? value : 0;
          const percentage = formatPercent(size / totalValue, 1);
          // The amount as the statement table writes it, at the unit's own
          // precision, never rounded to cents (w5/1285).
          const amount =
            (params.data as Partial<TreeMapData> | undefined)?.amount ?? "0";
          const formattedValue = formatNum(
            amount,
            unit,
            fractionDigitsOf(amount),
          );

          // Fava-style tooltip: "{value} USD ({percentage}) <em>{account}</em>";
          // a share under 0.1% reads "<0.1%".
          return `<div style="padding: 6px 8px; font-size: 13px;">
            ${escapeTooltipText(`${formattedValue} ${unit} (${percentage})`)}
            <br/><em style="color: var(--muted-foreground); font-style: italic;">${escapeTooltipText(name)}</em>
          </div>`;
        }) as TooltipComponentFormatterCallback<TooltipComponentFormatterCallbackParams>,
      },
      grid: {
        top: "10%",
        left: "2%",
        right: "2%",
        bottom: "5%",
        containLabel: true,
      },
      series: [
        {
          type: "treemap",
          data: [treeMapData],
          roam: false,
          // Zooming into a node with roam disabled and no breadcrumb leaves the
          // user stranded off-screen with no way back, so clicks are inert.
          nodeClick: false,
          top: "0%",
          bottom: "5%",
          left: "0%",
          right: "0%",
          breadcrumb: {
            show: false, // Hide breadcrumb navigation
          },
          label: {
            show: true,
            formatter: (params: { name?: string }) => {
              const name = params.name || "";
              // Show only the last part of the account name (after last ":")
              const shortName =
                typeof name === "string" ? name.split(":").pop() || name : name;
              return shortName;
            },
            fontSize: 12,
            fontWeight: "normal",
            color: labelColor,
            overflow: "truncate",
            ellipsis: "…",
          },
          labelLayout: (params) => {
            if (params.rect.width < 46 || params.rect.height < 18) {
              return { fontSize: 0, opacity: 0 };
            }
            return { hideOverlap: true };
          },
          upperLabel: {
            show: false, // Fava doesn't show upper labels
          },
          itemStyle: {
            borderColor: gapColor,
            borderWidth: 1,
            gapWidth: 2, // Fava uses paddingInner(2)
          },
          emphasis: {
            label: {
              show: true,
              fontWeight: "bold",
            },
            itemStyle: {
              // Subtle emphasis without shadows
              opacity: 0.85,
            },
          },
          levels: [
            {
              itemStyle: {
                borderColor: gapColor,
                borderWidth: 1,
                gapWidth: 2,
              },
            },
            {
              itemStyle: {
                borderColor: gapColor,
                borderWidth: 1,
                gapWidth: 2,
              },
            },
          ],
        },
      ],
      animation: true,
      animationDuration: 1000,
      animationEasing: "cubicOut",
    };
  }, [
    initialData,
    unit,
    sign,
    title,
    inverse,
    formatNum,
    formatPercent,
    isDarkTheme,
  ]);
  return (
    <div className={className}>
      <ReactECharts option={chartOption} style={styles} />
      <ChartUnitScope unit={unit} units={units} preferred={currency} />
    </div>
  );
}
