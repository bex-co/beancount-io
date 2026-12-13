import { Link } from "@tanstack/react-router";
import { GitCommit } from "lucide-react";
import { cn } from "@/common/lib/utils/utils";
import { useFormatRelativeTime } from "@/common/hooks/use-date-locale";
import { useTranslations } from "@/common/hooks/use-translations";
import { partSeparator } from "@/common/lib/format/part-separator";
import type { MouseEvent } from "react";

interface CommitListItemProps {
  commit: {
    sha: string;
    shortSha?: string | null;
    message: string;
    author: {
      name: string;
      email: string;
      date: string;
    };
  };
  ledgerId: string;
  isSelected?: boolean;
  onSelect?: (sha: string) => void;
}

export function CommitListItem({
  commit,
  ledgerId,
  isSelected = false,
  onSelect,
}: CommitListItemProps) {
  const { i18n } = useTranslations();
  const formatRelativeTime = useFormatRelativeTime();
  // Spaced by the row's gap: Persian's "،", not a middle dot that read as its
  // zero `۰` beside the time's digits (w23-routine/391).
  const mark = partSeparator(i18n.language).trim();
  const [ledgerOwner, ledgerName] = ledgerId.split("/");

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.button === 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey
    ) {
      onSelect?.(commit.sha);
    }
  };

  return (
    <Link
      to="/ledger/$ledgerOwner/$ledgerName/commit/$commitSha"
      params={{ ledgerOwner, ledgerName, commitSha: commit.sha }}
      aria-current={isSelected ? "page" : undefined}
      onClick={handleClick}
      className={cn(
        "group flex h-[60px] min-w-0 items-center gap-2.5 border-l-2 px-3 py-2 transition-colors",
        "focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        "forced-colors:transition-none forced-colors:focus-visible:[outline-style:solid] forced-colors:focus-visible:outline-2 forced-colors:focus-visible:-outline-offset-2 forced-colors:focus-visible:outline-[CanvasText]",
        isSelected
          ? "border-l-primary bg-accent/80 hover:bg-accent forced-colors:border-l-[Highlight]"
          : "border-l-transparent hover:bg-muted/60 forced-colors:border-l-[Canvas]",
      )}
      data-testid="commit-list-item"
    >
      <GitCommit
        className={cn(
          "size-4 shrink-0",
          isSelected
            ? "text-accent-foreground"
            : "text-muted-foreground group-hover:text-foreground",
        )}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        {/* Git supplies the message and author in any script: each takes its
            own direction, so an English message in Persian still truncates
            at its end. Sized to the text, the message stays at the row's
            start edge in either direction (w2/138). */}
        <p
          dir="auto"
          className="w-fit max-w-full truncate text-sm font-medium leading-5"
        >
          {commit.message.split("\n")[0]}
        </p>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs leading-4 text-muted-foreground">
          <span dir="auto" className="min-w-0 truncate">
            {commit.author.name}
          </span>
          <span aria-hidden="true">{mark}</span>
          <span className="shrink-0 font-mono">
            {commit.shortSha || commit.sha.substring(0, 7)}
          </span>
          <span aria-hidden="true">{mark}</span>
          <time
            dateTime={commit.author.date}
            className="min-w-0 truncate"
            title={new Date(commit.author.date).toLocaleString(i18n.language)}
          >
            {formatRelativeTime(new Date(commit.author.date))}
          </time>
        </div>
      </div>
    </Link>
  );
}
