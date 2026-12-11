import { useTranslations } from "@/common/hooks/use-translations";
import { useFormatCount } from "@/common/hooks/use-format-count";
import { cn } from "@/common/lib/utils/utils";

/**
 * A file or folder's ledger errors as a red pill. A tree row shows the
 * number (named "N errors" for assistive tech and on hover); a wide listing
 * has room to say it in words.
 */
export function ErrorCount({
  count,
  label = false,
  className,
}: {
  count: number;
  /** Show "N errors" in the pill instead of the bare number. */
  label?: boolean;
  /** A tree row ends with it (the default); a wide listing keeps it by the name. */
  className?: string;
}) {
  const { t } = useTranslations();
  const formatCount = useFormatCount();
  if (count === 0) return null;
  const text = t("ledgerEditor.fileErrorCount", { count });
  const pill =
    "inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[0.6875rem] font-semibold leading-none text-white tabular-nums dark:text-neutral-950";
  return (
    <span className={cn("ms-auto shrink-0 ps-2", className)}>
      {label ? (
        <span className={cn(pill, "px-2")}>
          <span className="sr-only">, </span>
          {text}
        </span>
      ) : (
        <>
          <span aria-hidden="true" title={text} className={pill}>
            {formatCount(count)}
          </span>
          <span className="sr-only">
            {", "}
            {text}
          </span>
        </>
      )}
    </span>
  );
}
