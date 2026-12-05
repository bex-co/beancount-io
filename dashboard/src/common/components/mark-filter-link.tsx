import type { ComponentProps } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "@/common/hooks/use-translations";
import { cn } from "@/common/lib/utils/utils";

interface MarkFilterLinkProps extends Omit<
  ComponentProps<"a">,
  "href" | "children" | "dir"
> {
  /** A `#tag` or `^link`, prefix included: the term the Journal filters by. */
  mark: string;
  ledgerOwner: string;
  ledgerName: string;
}

/**
 * A `#tag` or `^link` as a control rather than a label: it opens the Journal
 * filtered by that term, listing every entry and document that carries it,
 * the way a click on one adds it to Fava's filter. A real link, so ⌘/Ctrl- and
 * middle-click open the list in a new tab. The shared account and time
 * filters ride along; the filter becomes this term alone.
 *
 * It usually sits in a row that opens something else on click (a document's
 * file), so its own click stops there. Pass a `Badge` around it with `asChild`
 * to give it a badge's shape.
 */
export function MarkFilterLink({
  mark,
  ledgerOwner,
  ledgerName,
  className,
  onClick,
  ...props
}: MarkFilterLinkProps) {
  const { t } = useTranslations();
  const label = t("component.markFilterLink.filterJournal", { mark });
  return (
    <Link
      {...props}
      to="/ledger/$ledgerOwner/$ledgerName/journal"
      params={{ ledgerOwner, ledgerName }}
      search={{ filter: mark }}
      aria-label={label}
      title={label}
      // `#` takes the direction of the name after it, not the page's.
      dir="auto"
      className={cn(
        "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring forced-colors:focus-visible:[outline-style:solid] forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2 forced-colors:focus-visible:outline-[CanvasText]",
        className,
      )}
      onClick={(event) => {
        onClick?.(event);
        event.stopPropagation();
      }}
    >
      {mark}
    </Link>
  );
}
