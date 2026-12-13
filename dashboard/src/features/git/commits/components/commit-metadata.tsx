import { useEffect, useRef, useState } from "react";
import { useHydrated } from "@tanstack/react-router";
import { Check, Copy } from "lucide-react";
import { Button } from "@/common/components/ui/button";
import { TimestampTooltip } from "@/common/components/timestamp-tooltip";
import { useHydratedTime } from "@/common/hooks/use-date-locale";
import { usePartSeparator } from "@/common/hooks/use-part-separator";
import { useTranslations } from "@/common/hooks/use-translations";
import { toast } from "sonner";

interface CommitMetadataProps {
  sha: string;
  message: string;
  author: { name: string; email: string; date: string };
  stats: { additions: number; deletions: number; total: number };
  fileCount: number;
}

export function CommitMetadata({
  sha,
  message,
  author,
  stats,
  fileCount,
}: CommitMetadataProps) {
  const { t } = useTranslations();
  // Spaced by the row's gap: Persian's "،", not a middle dot that read as its
  // zero `۰` beside the time's and the file count's digits (w23-routine/391).
  const mark = usePartSeparator().trim();
  const hydrated = useHydrated();
  const hydratedTime = useHydratedTime();
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messageParts = message.split("\n");
  const firstLine = messageParts[0];
  const extendedMessage =
    messageParts.length > 1 ? messageParts.slice(1).join("\n").trim() : null;
  const commitDate = new Date(author.date);
  const exactStyle: Intl.DateTimeFormatOptions = {
    dateStyle: "medium",
    timeStyle: "long",
  };
  const exactTime = hydratedTime.exactTime(commitDate, exactStyle);
  const relativeTime = hydratedTime.relativeTime(commitDate, exactStyle);
  const shortSha = sha.substring(0, 7);

  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  const handleCopySha = async () => {
    try {
      await navigator.clipboard.writeText(sha);
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t("common.copyFailed"));
    }
  };

  return (
    <header className="space-y-3 p-4" data-testid="commit-metadata">
      <div className="min-w-0 space-y-2">
        <h1 className="text-xl font-semibold leading-7 tracking-tight">
          {firstLine}
        </h1>
        {extendedMessage && (
          <p className="whitespace-pre-wrap border-l-2 border-border pl-3 text-sm leading-5 text-muted-foreground">
            {extendedMessage}
          </p>
        )}
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
        <span
          dir="auto"
          className="max-w-full truncate font-medium text-foreground"
          title={author.email}
        >
          {author.name}
        </span>
        <span aria-hidden="true">{mark}</span>
        <TimestampTooltip dateTime={author.date} exactTime={exactTime}>
          {relativeTime}
        </TimestampTooltip>
        <span aria-hidden="true">{mark}</span>
        <div className="inline-flex h-7 items-center rounded-md bg-muted pl-2 text-foreground">
          <code>{shortSha}</code>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => void handleCopySha()}
            disabled={!hydrated}
            aria-label={`${copied ? t("common.copied") : t("common.copy")} ${sha}`}
          >
            {copied ? (
              <Check className="size-3.5 text-green-600 dark:text-green-400" />
            ) : (
              <Copy className="size-3.5" />
            )}
          </Button>
          <span className="sr-only" aria-live="polite">
            {copied ? t("common.copied") : ""}
          </span>
        </div>
        <span aria-hidden="true">{mark}</span>
        <span>{t("commits.fileCount", { count: fileCount })}</span>
        <span className="text-green-700 dark:text-green-400">
          {t("commits.additions", { count: stats.additions })}
        </span>
        <span className="text-red-700 dark:text-red-400">
          {t("commits.deletions", { count: stats.deletions })}
        </span>
      </div>
    </header>
  );
}
