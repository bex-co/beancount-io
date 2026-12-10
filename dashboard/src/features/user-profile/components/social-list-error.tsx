import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { cn } from "@/common/lib/utils/utils";

/**
 * A failed first read is not an empty list. Until it is retried the panel must
 * say the list could not be loaded, not that the person has no followers or
 * ledgers — the profile's own counts come from a different, still-successful
 * read.
 */
export function SocialListError({
  onRetry,
  retrying,
  className,
}: {
  onRetry: () => void;
  retrying: boolean;
  className?: string;
}) {
  const { t } = useTranslations();
  return (
    <div
      className={cn("flex flex-col items-center gap-3 py-6 sm:py-8", className)}
    >
      <p role="alert" className="text-sm text-destructive">
        {t("userProfile.listLoadError")}
      </p>
      <Button
        variant="outline"
        onClick={onRetry}
        loading={retrying}
        className="h-11 px-6"
      >
        {t("common.tryAgain")}
      </Button>
    </div>
  );
}
