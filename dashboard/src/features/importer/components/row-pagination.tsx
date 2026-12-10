import {
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/common/components/ui/pagination";
import { cn } from "@/common/lib/utils/utils";
import { useTranslations } from "@/common/hooks/use-translations";
import { useFormatCount } from "@/common/hooks/use-format-count";
import { ROWS_PER_PAGE } from "../lib/row-pages";

/** Pages either side of the current one before eliding the rest. */
const NEIGHBOURS = 2;

interface RowPaginationProps {
  /** Rows across every page. */
  total: number;
  /** The zero-based page shown, already clamped with `clampPage`. */
  page: number;
  onPageChange: (page: number) => void;
  /** The top of the rows, brought into view when the reader turns a page. */
  pageStartRef?: RefObject<HTMLElement | null>;
  className?: string;
}

/**
 * Page controls for a table of import rows; nothing while one page holds
 * them all. The range shown is announced, and a control the new page
 * disables (Next on the last page) hands focus to the current page's button.
 */
export function RowPagination({
  total,
  page,
  onPageChange,
  pageStartRef,
  className,
}: RowPaginationProps) {
  const { t } = useTranslations();
  const formatCount = useFormatCount();
  const containerRef = useRef<HTMLDivElement>(null);
  const turnedBy = useRef<HTMLButtonElement | null>(null);
  const pageCount = Math.max(1, Math.ceil(total / ROWS_PER_PAGE));

  useLayoutEffect(() => {
    const button = turnedBy.current;
    if (!button) return;
    turnedBy.current = null;
    pageStartRef?.current?.scrollIntoView?.({
      block: "start",
      inline: "nearest",
    });
    if (button.isConnected && !button.disabled) return;
    const active = document.activeElement;
    if (active && active !== button && active !== document.body) return;
    containerRef.current
      ?.querySelector<HTMLButtonElement>('[aria-current="page"]')
      ?.focus({ preventScroll: true });
  }, [page, pageStartRef]);

  if (total <= ROWS_PER_PAGE) return null;

  const turnTo = (event: MouseEvent<HTMLButtonElement>, next: number) => {
    if (next === page || next < 0 || next >= pageCount) return;
    turnedBy.current = event.currentTarget;
    onPageChange(next);
  };

  const pageButton = (index: number) => (
    <PaginationItem key={index}>
      <PaginationLink
        isActive={index === page}
        onClick={(event) => turnTo(event, index)}
      >
        {formatCount(index + 1)}
      </PaginationLink>
    </PaginationItem>
  );

  const start = Math.max(0, page - NEIGHBOURS);
  const end = Math.min(pageCount - 1, page + NEIGHBOURS);
  const items: ReactNode[] = [];
  if (start > 0) {
    items.push(pageButton(0));
    if (start > 1) {
      items.push(
        <PaginationItem key="start-ellipsis">
          <PaginationEllipsis />
        </PaginationItem>,
      );
    }
  }
  for (let index = start; index <= end; index++) items.push(pageButton(index));
  if (end < pageCount - 1) {
    if (end < pageCount - 2) {
      items.push(
        <PaginationItem key="end-ellipsis">
          <PaginationEllipsis />
        </PaginationItem>,
      );
    }
    items.push(pageButton(pageCount - 1));
  }

  const first = page * ROWS_PER_PAGE + 1;
  const last = Math.min((page + 1) * ROWS_PER_PAGE, total);

  return (
    <div
      ref={containerRef}
      className={cn(
        "flex flex-col items-center gap-2 sm:flex-row sm:justify-between",
        className,
      )}
    >
      <p
        className="text-sm text-muted-foreground"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {t("common.showingResultsRange", {
          first: formatCount(first),
          last: formatCount(last),
          total: formatCount(total),
        })}
      </p>
      <Pagination className="mx-0 w-auto">
        <PaginationContent className="flex-wrap justify-center">
          <PaginationItem>
            <PaginationPrevious
              onClick={(event) => turnTo(event, page - 1)}
              disabled={page === 0}
            />
          </PaginationItem>
          {items}
          <PaginationItem>
            <PaginationNext
              onClick={(event) => turnTo(event, page + 1)}
              disabled={page >= pageCount - 1}
            />
          </PaginationItem>
        </PaginationContent>
      </Pagination>
    </div>
  );
}
