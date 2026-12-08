import { useId } from "react";
import { Checkbox } from "@/common/components/ui/checkbox";
import { Label } from "@/common/components/ui/label";
import { useTranslations } from "@/common/hooks/use-translations";
import { cn } from "@/common/lib/utils/utils";
import type { AccountAvailabilityCheck } from "@/common/hooks/use-account-availability";

/** The inline notice under an account field the ledger would refuse. */
export function AccountAvailabilityNotice({
  check,
  account,
  day,
  openOn,
  message: override,
  disabled,
  className,
}: {
  check: AccountAvailabilityCheck;
  account: string;
  day: string | null;
  /**
   * The day "Also open" would open a never-opened account, when that is not
   * `day`: an import opens it on the earliest row that names it.
   */
  openOn?: string;
  /** Says why in place of the default text, which speaks of one entry. */
  message?: string;
  /** Freezes "Also open" while the write it shapes is pending. */
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useTranslations();
  const checkboxId = useId();
  const status = check.availability(account, day);
  if (status.kind === "open" || day === null) return null;

  const name = account.trim();
  const opening = check.willOpen(account, day);
  const message =
    override ??
    (status.kind === "unknown"
      ? t("journal.accountNotOpen", { account: name })
      : status.kind === "closed"
        ? t("journal.accountClosedBefore", {
            account: name,
            date: status.closedAt,
          })
        : t("journal.accountOpensAfter", {
            account: name,
            date: status.openedAt,
          }));

  return (
    <div role="status" className={cn("space-y-1 text-sm", className)}>
      <p className={cn(opening ? "text-muted-foreground" : "text-destructive")}>
        {message}
      </p>
      {status.kind === "unknown" && status.canOpen && (
        <div className="flex items-center gap-2">
          <Checkbox
            id={checkboxId}
            checked={opening}
            disabled={disabled}
            onCheckedChange={(checked) =>
              check.setAlsoOpen(name, checked === true)
            }
          />
          <Label htmlFor={checkboxId} className="font-normal">
            {t("journal.alsoOpenAccount", {
              account: name,
              date: openOn ?? day,
            })}
          </Label>
        </div>
      )}
    </div>
  );
}
