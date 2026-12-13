import type { ReactNode } from "react";
import { usePartSeparator } from "@/common/hooks/use-part-separator";
import { cn } from "@/common/lib/utils/utils";

/**
 * The column every ledger page sits in: the full width up to a reading
 * width, then centred, so moving between pages never shifts the title or
 * the edge of the content. The shell gives it the same gutter everywhere.
 * Workspace pages (Monaco editor, commit split-view) opt into `workspace`
 * to claim the full viewport width and internal pane scrolling.
 */
export function LedgerPage({
  variant = "standard",
  className,
  children,
}: {
  variant?: "standard" | "workspace";
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        variant === "workspace"
          ? "flex h-full min-h-0 w-full flex-1 flex-col"
          : "mx-auto w-full max-w-[85rem] pb-8",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * How a ledger page opens: its name, then either the ledger context + live
 * metadata ("sample-book · 63 accounts") or a concise description. Actions
 * sit at the end of those two lines on wider screens and wrap cleanly onto
 * their own row on phones so neither the title nor subtitle is squeezed.
 */
export function LedgerPageHeading({
  title,
  status,
  context,
  meta,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  /** A status associated with the title, outside the heading's name. */
  status?: ReactNode;
  /** The ledger's name, as the ledger gives it. */
  context?: string;
  /** What the page holds, once known; left out while it loads. */
  meta?: ReactNode;
  /** Concise subtitle when the page does not use `context · meta`. */
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  // Before the meta's count: Persian's "، ", not a middle dot that read as its
  // zero `۰` beside "۶۳" (w23-routine/391).
  const separator = usePartSeparator();
  const heading = (
    <h1 className="min-w-0 text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
      {title}
    </h1>
  );
  return (
    <div
      className={cn(
        "flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-6",
        className,
      )}
    >
      <div className="min-w-0">
        {status ? (
          <div className="flex flex-wrap items-baseline gap-x-3">
            {heading}
            {status}
          </div>
        ) : (
          heading
        )}
        {context ? (
          <p className="mt-0.5 truncate text-sm text-muted-foreground tabular-nums">
            <span dir="auto" translate="no">
              {context}
            </span>
            {meta && (
              <span>
                {separator}
                {meta}
              </span>
            )}
          </p>
        ) : description ? (
          <p className="mt-0.5 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {actions}
    </div>
  );
}
