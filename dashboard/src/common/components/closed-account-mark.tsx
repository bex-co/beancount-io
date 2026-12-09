import { Badge } from "@/common/components/ui/badge";
import { useTranslations } from "@/common/hooks/use-translations";

export function ClosedAccountMark({ closedAt }: { closedAt: string }) {
  const { t } = useTranslations();
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      <Badge
        variant="outline"
        className="border-border bg-muted/50 px-1.5 py-0 text-muted-foreground"
      >
        {t("page.accounts.closed")}
      </Badge>
      <time dateTime={closedAt} dir="ltr" className="tabular-nums">
        {closedAt}
      </time>
    </span>
  );
}
