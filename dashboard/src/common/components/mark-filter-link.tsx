import type { ComponentProps, MouseEvent } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "@/common/hooks/use-translations";
import { normalizeLedgerSearchValue } from "@/common/lib/ledger-search-params/parse";
import { addFilterTerm } from "@/common/lib/ledger-search-params/filter-term";
import { cn } from "@/common/lib/utils/utils";

type MarkLinkProps = Omit<ComponentProps<"a">, "href" | "children" | "dir"> & {
  /** A `#tag` or `^link`, prefix included: the term the list filters by. */
  mark: string;
};

interface MarkFilterLinkProps extends MarkLinkProps {
  ledgerOwner: string;
  ledgerName: string;
}

/**
 * What both mark links share: the name and tooltip, the direction, the focus
 * ring, and a click that stops at the mark. It usually sits in a row that
 * opens something else on click (an entry, a document's file).
 */
function markLinkProps(
  label: string,
  className: string | undefined,
  onClick: ((event: MouseEvent<HTMLAnchorElement>) => void) | undefined,
) {
  return {
    "aria-label": label,
    title: label,
    // `#` takes the direction of the name after it, not the page's.
    dir: "auto" as const,
    className: cn(
      "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring forced-colors:focus-visible:[outline-style:solid] forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2 forced-colors:focus-visible:outline-[CanvasText]",
      className,
    ),
    onClick: (event: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      event.stopPropagation();
    },
  };
}

/**
 * A `#tag` or `^link` as a control rather than a label: it opens the Journal
 * filtered by that term, listing every entry and document that carries it,
 * the way a click on one adds it to Fava's filter. A real link, so ⌘/Ctrl- and
 * middle-click open the list in a new tab. The shared account and time
 * filters ride along; the filter becomes this term alone.
 *
 * Pass a `Badge` around it with `asChild` to give it a badge's shape.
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
  return (
    <Link
      {...props}
      {...markLinkProps(
        t("component.markFilterLink.filterJournal", { mark }),
        className,
        onClick,
      )}
      to="/ledger/$ledgerOwner/$ledgerName/journal"
      params={{ ledgerOwner, ledgerName }}
      search={{ filter: mark }}
    >
      {mark}
    </Link>
  );
}

/**
 * The page's search with `mark` added to its filter and the page offset
 * dropped. The router types a search relative to an unnamed page loosely, so
 * the result keeps the type it was given, as the shared filters' own writes
 * do.
 */
function withMark<Search extends object>(previous: Search, mark: string) {
  const search = previous as Record<string, unknown>;
  return {
    ...search,
    filter: addFilterTerm(normalizeLedgerSearchValue(search.filter), mark),
    offset: undefined,
  } as Search;
}

/**
 * A `#tag` or `^link` in a list of entries that narrows that list: the page
 * it is on, with the term added to its filter, as a click on one in Fava's
 * journal does (w5/1266). The page offset drops, as it does whenever the
 * filter changes. A real link, so ⌘/Ctrl- and middle-click open the narrowed
 * list in a new tab. It takes the color of the text around it, stays whole on
 * its line ("#trip-new-york-2025" never splits at a hyphen) and underlines
 * under the pointer.
 */
export function AddMarkFilterLink({
  mark,
  className,
  onClick,
  ...props
}: MarkLinkProps) {
  const { t } = useTranslations();
  return (
    <Link
      {...props}
      {...markLinkProps(
        t("component.markFilterLink.addToFilter", { mark }),
        cn("whitespace-nowrap underline-offset-2 hover:underline", className),
        onClick,
      )}
      to="."
      search={(previous) => withMark(previous, mark)}
    >
      {mark}
    </Link>
  );
}
