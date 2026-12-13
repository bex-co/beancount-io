import { Link } from "@tanstack/react-router";
import { ArrowRight, GitCommit, History } from "lucide-react";
import { isValid } from "date-fns";
import { Button } from "@/common/components/ui/button";
import { LedgerActivityText } from "@/common/components/ledger-activity";
import { TimestampTooltip } from "@/common/components/timestamp-tooltip";
import { ledgerActivityFromTitle } from "@/common/lib/ledger-activity";
import { useHydratedTime } from "@/common/hooks/use-date-locale";
import { usePartSeparator } from "@/common/hooks/use-part-separator";
import { useTranslations } from "@/common/hooks/use-translations";
import { FeedSource, type GetFeedQuery } from "@/graphql/definitions";
import { getLedgerDestination } from "../lib/feed-destination";

type FeedItem = GetFeedQuery["getFeed"]["items"][number];

function FeedTimestamp({ publishedAt }: { publishedAt: string }) {
  const { exactTime, relativeTime } = useHydratedTime();
  const publishDate = new Date(publishedAt);
  const style = { dateStyle: "medium", timeStyle: "long" } as const;

  if (!isValid(publishDate)) {
    return (
      <time dateTime={publishedAt} className="text-xs text-muted-foreground">
        {publishedAt}
      </time>
    );
  }

  return (
    <TimestampTooltip
      dateTime={publishDate.toISOString()}
      exactTime={exactTime(publishDate, style)}
      className="text-xs text-muted-foreground"
    >
      {relativeTime(publishDate, style)}
    </TimestampTooltip>
  );
}

function LedgerActivityCard({ item }: { item: FeedItem }) {
  const { t } = useTranslations();
  // The mark between the name, the author and the time, spaced by the row's
  // gap: Persian's "،", not a middle dot that read as its zero `۰` beside the
  // time's digits (w23-routine/391).
  const mark = usePartSeparator().trim();
  const destination = getLedgerDestination(item);
  const ActivityIcon = destination?.commitSha ? GitCommit : History;
  const activity =
    item.source === FeedSource.LedgerRss
      ? ledgerActivityFromTitle(item.title)
      : null;
  const title = activity ? <LedgerActivityText {...activity} /> : item.title;

  return (
    <article className="overflow-hidden rounded-xl border bg-card shadow-sm transition-shadow duration-200 hover:shadow-md motion-reduce:transition-none">
      <div className="flex items-start gap-3 p-4 sm:gap-4 sm:p-5">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <ActivityIcon className="size-4" aria-hidden="true" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {destination ? (
              <Link
                to="/ledger/$ledgerOwner/$ledgerName"
                params={{
                  ledgerOwner: destination.owner,
                  ledgerName: destination.name,
                }}
                className="font-semibold text-foreground hover:text-primary hover:underline hover:underline-offset-4"
              >
                {destination.name}
              </Link>
            ) : (
              <span className="font-semibold text-foreground">{title}</span>
            )}
            {item.author && (
              <span className="text-sm text-muted-foreground">
                {mark} {item.author}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="hidden text-muted-foreground/60 sm:inline"
              >
                {mark}
              </span>
              <FeedTimestamp publishedAt={item.publishedAt} />
            </span>
          </div>
          {destination && (
            <p className="mt-1 text-sm text-muted-foreground">{title}</p>
          )}
        </div>

        {destination && (
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="-mr-2 shrink-0 text-muted-foreground"
          >
            <Link
              to="/ledger/$ledgerOwner/$ledgerName/commits"
              params={{
                ledgerOwner: destination.owner,
                ledgerName: destination.name,
              }}
              aria-label={t("commits.versionHistory")}
            >
              <History className="size-4" />
              <span className="hidden sm:inline">
                {t("commits.versionHistory")}
              </span>
            </Link>
          </Button>
        )}
      </div>

      {(item.summary || destination?.commitSha) && (
        <div className="border-t border-border bg-muted/20 px-4 py-3 sm:px-5">
          {item.summary && (
            <div className="space-y-1 text-sm text-muted-foreground">
              {item.summary
                .split("\n")
                .filter(Boolean)
                .map((line, index) => (
                  <p
                    key={`${line}-${index}`}
                    dir="auto"
                    className="w-fit max-w-full truncate"
                  >
                    {line}
                  </p>
                ))}
            </div>
          )}
          {destination?.commitSha && (
            <div className="mt-2 flex items-center justify-between gap-3">
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                {destination.commitSha.slice(0, 7)}
              </code>
              <Button asChild variant="link" size="sm" className="px-0">
                <Link
                  to="/ledger/$ledgerOwner/$ledgerName/commit/$commitSha"
                  params={{
                    ledgerOwner: destination.owner,
                    ledgerName: destination.name,
                    commitSha: destination.commitSha,
                  }}
                >
                  {t("commits.changes")}
                  <ArrowRight className="size-4 rtl:rotate-180" />
                </Link>
              </Button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

/**
 * One row of the Activity feed. Every item here is ledger activity; releases
 * and blog posts render through their own sections on the dashboard home.
 */
export function FeedCard(item: FeedItem) {
  return <LedgerActivityCard item={item} />;
}
