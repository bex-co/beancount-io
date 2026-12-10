import { Badge } from "@/common/components/ui/badge";
import { useTranslations } from "@/common/hooks/use-translations";

export function ClosedAccountMark({
  closedAt,
  isClosed,
}: {
  closedAt: string;
  isClosed: boolean;
}) {
  const { t } = useTranslations();
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      <Badge
        variant="outline"
        className="border-border bg-muted/50 px-1.5 py-0 text-muted-foreground"
      >
        {t(isClosed ? "page.accounts.closed" : "page.accounts.closes")}
      </Badge>
      <time dateTime={closedAt} dir="ltr" className="tabular-nums">
        {closedAt}
      </time>
    </span>
  );
}
