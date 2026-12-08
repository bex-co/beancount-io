import { ChevronRight, CircleAlert } from "lucide-react";
import { useTranslations } from "@/common/hooks/use-translations";
import { formatUngrouped } from "@/common/lib/format/format-number";
import type { FileError } from "./text-editor-utils";

/**
 * The open file's ledger errors, above the editor: how many there are, and
 * each one's line and message as a control that moves the editor there. The
 * editor still marks each line; this makes an error findable from wherever
 * the file opened (a ledger opens at its end).
 */
export function FileErrorsStrip({
  errors,
  onGoToLine,
}: {
  errors: FileError[];
  onGoToLine: (line: number) => void;
}) {
  const { t, i18n } = useTranslations();
  const sorted = [...errors].sort((a, b) => (a.lineno ?? 0) - (b.lineno ?? 0));
  return (
    <section
      aria-label={t("ledgerEditor.fileErrorCount", { count: errors.length })}
      className="shrink-0 border-b bg-destructive/5 dark:bg-destructive/10"
    >
      <ul className="max-h-[7.5rem] overflow-y-auto py-1">
        {sorted.map((error, index) => (
          <li key={`${error.lineno ?? 0}-${index}`}>
            <button
              type="button"
              disabled={!error.lineno}
              onClick={() => error.lineno && onGoToLine(error.lineno)}
              className="group flex w-full min-w-0 items-start gap-2 px-3 py-1.5 text-start text-sm outline-none hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11 pointer-coarse:items-center"
            >
              <CircleAlert
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-destructive pointer-coarse:mt-0"
              />
              {error.lineno ? (
                // Reads as a link: it moves the editor to the line.
                <span className="shrink-0 font-medium text-destructive tabular-nums underline decoration-destructive/40 underline-offset-4 group-hover:decoration-destructive">
                  {t("page.errors.line")}{" "}
                  {formatUngrouped(error.lineno, i18n.language)}
                </span>
              ) : null}{" "}
              <span className="min-w-0 flex-1">
                <span className="text-foreground/90 line-clamp-2">
                  {error.message}
                </span>
                {/* The ledger's fix, under the error it names (w5/1380). The
                    space keeps the two apart in the button's name. */}
                {error.hint && (
                  <>
                    {" "}
                    <span className="text-muted-foreground line-clamp-2">
                      {error.hint}
                    </span>
                  </>
                )}
              </span>
              {error.lineno ? (
                <ChevronRight
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground pointer-coarse:mt-0 rtl:-scale-x-100"
                />
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
