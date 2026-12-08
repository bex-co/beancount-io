import {
  Fragment,
  useState,
  useEffect,
  useMemo,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Link, useHydrated } from "@tanstack/react-router";
import type { SerializableTreeNode } from "@/graphql/definitions";
import { useLedger } from "@/common/hooks/use-ledger";
import { useTranslations } from "@/common/hooks/use-translations";
import { useFormatNumber } from "@/common/hooks/use-format-number";
import { useAccountReportEligibility } from "@/common/hooks/use-account-report-eligibility";
import { fractionDigitsOf } from "@/common/lib/format/format-number";
import { cn } from "@/common/lib/utils/utils";
import { createLedgerId } from "@/common/lib/utils/encode";
import { isZeroStatementAmount } from "@/features/reports/export/presentation";
import type {
  HierarchyListNode,
  HierarchySummaryRow,
} from "./hierarchy-list-types";

export type { HierarchyListNode, HierarchySummaryRow };

interface HierarchyListProps {
  data: HierarchyListNode[];
  className?: string;
  primaryCurrency?: string;
  collapsePatterns?: string[];
  summaryRows?: HierarchySummaryRow[];
  /** Accessible name when no heading id is available. */
  ariaLabel?: string;
  /** Prefer associating the table with an existing localized heading. */
  ariaLabelledBy?: string;
  /**
   * Set when an enclosing landmark (a card's `<section aria-labelledby>`)
   * already carries this table's name. The scroll container is then a named
   * group, not a second region of the same name (w5/1240).
   */
  withinNamedSection?: boolean;
}

interface TreeNodeProps {
  node: HierarchyListNode;
  level: number;
  /** The rendered parent's account; labels are relative to it. */
  parentAccount?: string;
  expandedNodes: Set<string>;
  onToggle: (nodePath: string) => void;
  hasReport: (account: string) => boolean;
  primaryCurrency?: string;
}

/** Stable empty forest so a null/undefined `data` doesn't churn effect deps. */
const NO_NODES: HierarchyListNode[] = [];

const ROW_CLASS =
  "border-b border-border last:border-b-0 hover:bg-muted/40 transition-colors";
const CELL_PAD = "py-2 px-2.5 sm:px-3 align-middle";
/**
 * From `sm` up the Account column takes what the amount columns leave:
 * `max-w-0` keeps a long label from widening it, which in an auto-layout table
 * pushed every amount past the card's edge (w5/1405), and `w-full` gives it
 * the rest. Below `sm` a card is the screen's width and the table scrolls, as
 * it always has (w0/014).
 */
const ACCOUNT_CELL = "w-full sm:max-w-0";
/**
 * A row header keeps room for its indent, padding, expander and the first few
 * characters of its label, so a deep row still reads on a narrow card and the
 * table scrolls instead.
 */
const ROW_HEADER_MIN =
  "sm:min-w-[calc(var(--row-indent)+0.75rem+1.875rem+4rem)]";
/**
 * Depth indents from the leading edge: `paddingLeft` indented nothing in RTL
 * (Persian), where it padded the trailing side and every depth ended flush.
 */
const indentStyle = (level: number) => {
  const indent = `${level * 20 + 8}px`;
  return {
    paddingInlineStart: indent,
    "--row-indent": indent,
  } as CSSProperties;
};
/**
 * A summary label starts past the root indent (8px), an expander's width
 * (24px) and an 8px gap, where it sat beside a spacer.
 */
const SUMMARY_LABEL_INDENT = { paddingInlineStart: "40px" };
/**
 * An account label: one 24px line beside its expander (`w-6` and `me-1.5`,
 * 1.875rem), cut at its end with an ellipsis once the column is narrower than
 * the name.
 */
const LABEL_CLASS =
  "inline-block min-h-6 max-w-[calc(100%-1.875rem)] truncate align-top font-mono font-medium text-sm leading-6";
/** Keeps rows without an expander aligned with rows that have one. */
const ExpanderSpacer = () => (
  <span className="me-1.5 inline-block w-6 align-top" aria-hidden="true" />
);

/** Missing or zero amounts ("", "0", "0.00", …) read as a dash. */
function isZeroAmount(value: unknown): boolean {
  const text = String(value ?? "").trim();
  return text === "" || isZeroStatementAmount(text);
}

const Dash = () => (
  <span className="text-sm text-muted-foreground font-mono">-</span>
);

function PrimaryCurrencyColumn({
  balanceData,
  primaryCurrency,
  inverted,
}: {
  balanceData: Record<string, unknown>;
  primaryCurrency: string;
  inverted?: boolean;
}) {
  const formatNum = useFormatNumber();
  const raw = balanceData[primaryCurrency];
  if (isZeroAmount(raw)) return <Dash />;
  const value = Number(raw);
  return (
    <span className="text-sm font-mono tabular-nums whitespace-nowrap [overflow-wrap:normal]">
      {formatNum(
        inverted ? -value : value,
        primaryCurrency,
        fractionDigitsOf(String(raw)),
      )}
    </span>
  );
}

function OtherBalancesCell({
  balanceData,
  primaryCurrency = "USD",
  inverted,
  label,
}: {
  balanceData: Record<string, unknown>;
  primaryCurrency?: string;
  inverted?: boolean;
  /** The account or summary row this cell belongs to, for the control's name. */
  label?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const { t } = useTranslations();
  const formatNum = useFormatNumber();
  // Server-rendered, but it reveals amounts from client state: a click before
  // hydration attaches onClick is lost, so it waits until it can respond.
  const hydrated = useHydrated();
  const currencyUpper = primaryCurrency?.toUpperCase();
  const currencyLower = primaryCurrency?.toLowerCase();

  // Non-primary balances; zero legs (e.g. a total whose IRAUSD entries cancel
  // out) are omitted rather than shown as "0 IRAUSD".
  const otherBalances = useMemo(
    () =>
      Object.entries(balanceData)
        .filter(
          ([key, value]) =>
            key !== currencyUpper &&
            key !== currencyLower &&
            !isZeroAmount(value),
        )
        .map(([commodity, value]) => ({
          commodity,
          value: Number(value),
          digits: fractionDigitsOf(String(value)),
        })),
    [balanceData, currencyUpper, currencyLower],
  );

  if (otherBalances.length === 0) {
    return (
      <td className={cn(CELL_PAD, "w-px text-end whitespace-nowrap")}>
        <Dash />
      </td>
    );
  }
  // The compact form keeps wide rows readable, but the count used to be inert
  // text: it advertised amounts with no way to see them. Revealing them in
  // place keeps the table relationships and the reader's focus intact, which a
  // popover over a horizontally scrolling table would not.
  const shown = expanded ? otherBalances : otherBalances.slice(0, 3);
  // Each amount is an inline block as wide as the cell, so the amounts stack
  // as before while a copied row stays on one line: Chrome's plain-text copy
  // breaks the line around every block, which put the first amount on a line
  // of its own (w3-routine/676). The space between them is where the line wraps, and
  // what separates them in a copy. Line height 0 leaves the cell no strut of
  // its own, so the amounts keep their 20px lines and 4px gaps.
  return (
    <td className={cn(CELL_PAD, "w-px text-end [line-height:0]")}>
      {shown.map(({ commodity, value, digits }, index) => (
        <Fragment key={commodity}>
          {index > 0 && " "}
          <span className="inline-block w-full align-top text-sm whitespace-nowrap [overflow-wrap:normal] not-last:mb-1">
            <span className="text-muted-foreground font-mono tabular-nums">
              {formatNum(inverted ? -value : value, commodity, digits)}
            </span>{" "}
            <span className="text-muted-foreground">{commodity}</span>
          </span>
        </Fragment>
      ))}
      {otherBalances.length > 3 && (
        // The line height the cell's text would have, as before; a control,
        // so it stays out of a copied row.
        <span className="inline-block w-full align-top whitespace-nowrap select-none [line-height:1.5]">
          <button
            type="button"
            disabled={!hydrated}
            onClick={(event) => {
              event.stopPropagation();
              setExpanded((open) => !open);
            }}
            aria-expanded={expanded}
            aria-label={t("common.otherBalancesLabel", {
              account: label ?? "",
            })}
            className="cursor-pointer text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {expanded
              ? t("common.showLess")
              : t("common.moreCount", { count: otherBalances.length - 3 })}
          </button>
        </span>
      )}
    </td>
  );
}

/** The two amount cells shared by tree rows and summary rows. */
function AmountCells({
  balanceData,
  primaryCurrency = "USD",
  inverted,
  label,
}: {
  balanceData: Record<string, unknown>;
  primaryCurrency?: string;
  inverted?: boolean;
  label?: string;
}): ReactNode {
  return (
    <>
      <td className={cn(CELL_PAD, "w-px text-end whitespace-nowrap")}>
        <PrimaryCurrencyColumn
          balanceData={balanceData}
          primaryCurrency={primaryCurrency}
          inverted={inverted}
        />
      </td>
      <OtherBalancesCell
        label={label}
        balanceData={balanceData}
        primaryCurrency={primaryCurrency}
        inverted={inverted}
      />
    </>
  );
}

/**
 * Individual tree node: one table row plus recursively rendered children as
 * sibling rows (tables cannot nest rows).
 */
function TreeNode({
  node,
  level,
  parentAccount,
  expandedNodes,
  onToggle,
  hasReport,
  primaryCurrency = "USD",
}: TreeNodeProps) {
  const hasChildren = node.children && node.children.length > 0;
  const isExpanded = expandedNodes.has(node.account);
  const { ledgerOwner, ledgerName } = useLedger();
  const { t } = useTranslations();
  // The expander is server-rendered with the tree, but a click before
  // hydration attaches onClick was dropped and not replayed (w3-routine/673), so it
  // stays disabled, named and showing its state, until it can respond.
  const hydrated = useHydrated();
  // Use balance_children for the total value (includes all children)
  const balanceData: Record<string, unknown> =
    node.balanceChildren || node.balance || {};
  // Label relative to the rendered parent; rows without one (roots, or a
  // forest mixing roots) show their full path.
  const label =
    parentAccount && node.account.startsWith(`${parentAccount}:`)
      ? node.account.slice(parentAccount.length + 1)
      : node.account;

  return (
    <>
      <tr
        className={cn(ROW_CLASS, hasChildren && "cursor-pointer")}
        onClick={hasChildren ? () => onToggle(node.account) : undefined}
      >
        {/* Inline boxes side by side, not a flex row: Chrome's plain-text
            copy breaks the line around every block, flex items included, so
            a copied row read "Assets", "80,149.81" and "25 VACHR" on lines of
            their own (w3-routine/676). Top-aligned 24px boxes keep the row's
            height and the label's place. The label truncates beside its
            expander, its whole name in its title, so the amounts keep their
            width (w5/1405); a marker that no longer fits wraps under it. */}
        <th
          scope="row"
          className={cn(
            CELL_PAD,
            ACCOUNT_CELL,
            ROW_HEADER_MIN,
            "font-normal text-start",
          )}
          style={indentStyle(level)}
        >
          <span className="inline-block max-w-full align-top whitespace-nowrap">
            {hasChildren ? (
              <button
                type="button"
                className="me-1.5 inline-flex size-6 items-center justify-center rounded align-top hover:bg-muted"
                disabled={!hydrated}
                aria-expanded={isExpanded}
                aria-label={t("common.toggleAccountChildren", {
                  account: node.account,
                })}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggle(node.account);
                }}
              >
                {isExpanded ? (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronRight
                    className="h-4 w-4 rtl:rotate-180"
                    aria-hidden="true"
                  />
                )}
              </button>
            ) : (
              <ExpanderSpacer />
            )}
            {hasReport(node.account) ? (
              <Link
                to="/ledger/$ledgerOwner/$ledgerName/account/$accountName"
                params={{
                  ledgerOwner,
                  ledgerName,
                  accountName: node.account,
                }}
                title={node.account}
                dir="auto"
                className={cn(
                  LABEL_CLASS,
                  "min-w-6 text-primary hover:text-primary/80 hover:underline underline-offset-4",
                )}
                onClick={(e) => e.stopPropagation()}
              >
                {label}
              </Link>
            ) : (
              <span title={node.account} dir="auto" className={LABEL_CLASS}>
                {label}
              </span>
            )}
          </span>
          {/* A marker, not data: it stays out of a copied row, where it
              would run into the label. */}
          {node.roleSource === "declared" ? (
            <span
              className="ms-2 inline-flex min-h-6 items-center align-top text-xs text-muted-foreground select-none"
              title={t("page.cashFlow.declaredRoleTooltip")}
            >
              {t("page.cashFlow.declaredRoleBadge")}
            </span>
          ) : null}
        </th>

        <AmountCells
          balanceData={balanceData}
          primaryCurrency={primaryCurrency}
          inverted={node.inverted}
          label={node.account}
        />
      </tr>

      {hasChildren && isExpanded
        ? node.children.map((child) => (
            <TreeNode
              key={(child as HierarchyListNode).account}
              node={{
                ...(child as HierarchyListNode),
                inverted: node.inverted,
              }}
              level={level + 1}
              parentAccount={node.account}
              expandedNodes={expandedNodes}
              onToggle={onToggle}
              hasReport={hasReport}
              primaryCurrency={primaryCurrency}
            />
          ))
        : null}
    </>
  );
}

/**
 * Plain summary row (e.g. a section total): label as text, amounts through
 * the same columns as tree rows. No account link, no expander.
 */
function SummaryRow({
  row,
  primaryCurrency = "USD",
}: {
  row: HierarchySummaryRow;
  primaryCurrency?: string;
}) {
  return (
    <tr className={cn(ROW_CLASS, row.bold && "font-semibold bg-muted/20")}>
      {/* Prose label: it wraps, under its own start, and is the cell's own
          text so a copied row stays on one line (w3-routine/676). */}
      <th
        scope="row"
        className={cn(
          CELL_PAD,
          ACCOUNT_CELL,
          "font-inherit text-start text-sm break-words",
        )}
        style={SUMMARY_LABEL_INDENT}
      >
        {row.label}
      </th>

      <AmountCells
        balanceData={row.balance}
        primaryCurrency={primaryCurrency}
        inverted={row.inverted}
        label={row.label}
      />
    </tr>
  );
}

/**
 * Recursively collects all account paths from a tree node and its children
 */
function collectAllAccountPaths(
  node: SerializableTreeNode,
  paths: Set<string> = new Set(),
): Set<string> {
  paths.add(node.account);
  if (node.children && node.children.length > 0) {
    node.children.forEach((child) => {
      collectAllAccountPaths(child as SerializableTreeNode, paths);
    });
  }
  return paths;
}

/**
 * Collects all account paths from an array of tree nodes
 */
function getAllAccountPaths(nodes: HierarchyListNode[]): Set<string> {
  const allPaths = new Set<string>();
  nodes.forEach((node) => {
    collectAllAccountPaths(node, allPaths);
  });
  return allPaths;
}

/**
 * Computes the initial set of expanded nodes, excluding accounts that match
 * any of the provided collapse patterns (regex strings).
 */
function getInitialExpandedNodes(
  nodes: HierarchyListNode[],
  collapsePatterns: string[],
): Set<string> {
  const allPaths = getAllAccountPaths(nodes);
  if (collapsePatterns.length === 0) return allPaths;
  const expanded = new Set<string>();
  for (const path of allPaths) {
    const shouldCollapse = collapsePatterns.some((pattern) => {
      try {
        return new RegExp(pattern).test(path);
      } catch {
        return false;
      }
    });
    if (!shouldCollapse) expanded.add(path);
  }
  return expanded;
}

/**
 * Hierarchy List Component
 * Displays hierarchical data as a collapsible native table
 */
export function HierarchyList({
  data: dataProp,
  className,
  primaryCurrency = "USD",
  collapsePatterns = [],
  summaryRows = [],
  ariaLabel,
  ariaLabelledBy,
  withinNamedSection = false,
}: HierarchyListProps) {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = useLedger();
  const hasReport = useAccountReportEligibility(
    createLedgerId(ledgerOwner, ledgerName),
  );
  const data = dataProp ?? NO_NODES;

  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(() =>
    getInitialExpandedNodes(data, collapsePatterns),
  );

  // Update expanded nodes when data or collapse patterns change
  useEffect(() => {
    setExpandedNodes(getInitialExpandedNodes(data, collapsePatterns));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, collapsePatterns.join(",")]);

  const handleToggle = (nodePath: string) => {
    setExpandedNodes((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(nodePath)) {
        newSet.delete(nodePath);
      } else {
        newSet.add(nodePath);
      }
      return newSet;
    });
  };

  if (data.length === 0 && summaryRows.length === 0) {
    return (
      <div
        className={`text-center text-muted-foreground py-8 ${className || ""}`}
      >
        {t("common.noDataFound")}
      </div>
    );
  }

  const tableLabel =
    ariaLabel ?? (ariaLabelledBy ? undefined : t("common.accountColumn"));

  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: `
          .hierarchy-scroll::-webkit-scrollbar {
            width: 6px;
          }
          .hierarchy-scroll::-webkit-scrollbar-track {
            background: hsl(var(--muted));
            border-radius: 3px;
          }
          .hierarchy-scroll::-webkit-scrollbar-thumb {
            background: hsl(var(--muted-foreground) / 0.3);
            border-radius: 3px;
          }
          .hierarchy-scroll::-webkit-scrollbar-thumb:hover {
            background: hsl(var(--muted-foreground) / 0.5);
          }
        `,
        }}
      />

      {/* The Account column gives way first, so the amounts fit a half-width
          card. When they cannot (a deep row on a phone, or amounts alone
          wider than the card), a named, focusable container lets keyboard
          users scroll to them even when the table has no links, as in
          summary-only cards (w0/014). It is a region only when nothing around
          it is one already: inside a card's named section it is a group, so
          landmark navigation meets each card once (w5/1240). */}
      <div className="relative">
        <div
          role={withinNamedSection ? "group" : "region"}
          tabIndex={0}
          aria-label={tableLabel}
          aria-labelledby={ariaLabelledBy}
          className={`@container hierarchy-scroll overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className || ""}`}
          style={{
            scrollbarWidth: "thin",
            scrollbarColor:
              "hsl(var(--muted-foreground) / 0.3) hsl(var(--muted))",
          }}
        >
          <table
            className="w-full table-auto border-collapse"
            aria-label={tableLabel}
            aria-labelledby={ariaLabelledBy}
          >
            <thead>
              <tr
                className={cn(
                  "border-b border-border bg-muted/40 font-medium text-xs text-muted-foreground",
                )}
              >
                <th
                  scope="col"
                  className={cn(CELL_PAD, ACCOUNT_CELL, "truncate text-start")}
                >
                  {t("common.accountColumn")}
                </th>
                <th
                  scope="col"
                  className={cn(CELL_PAD, "w-px text-end whitespace-nowrap")}
                >
                  {primaryCurrency}
                </th>
                <th
                  scope="col"
                  className={cn(CELL_PAD, "w-px text-end whitespace-nowrap")}
                >
                  {t("common.otherColumn")}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((node) => (
                <TreeNode
                  key={node.account}
                  node={node}
                  level={0}
                  expandedNodes={expandedNodes}
                  onToggle={handleToggle}
                  hasReport={hasReport}
                  primaryCurrency={primaryCurrency}
                />
              ))}

              {summaryRows.map((row, index) => (
                <SummaryRow
                  key={index}
                  row={row}
                  primaryCurrency={primaryCurrency}
                />
              ))}
            </tbody>
          </table>
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 end-0 w-6 bg-gradient-to-l rtl:bg-gradient-to-r from-card to-transparent sm:hidden"
        />
      </div>
    </>
  );
}
