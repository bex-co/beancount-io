import { useCallback, useEffect, useRef, type RefObject } from "react";
import { useTranslations } from "@/common/hooks/use-translations";

/**
 * Whether the figures on screen may be old, for whatever takes them off the
 * page. There, a toast or the header's Out of date says so. Neither goes along
 * with a printout or a file, which carry the time they were made. Both ask
 * here: the printout through `RefreshFailedPrintNotice`, a file through
 * {@link useOutOfDateNotice}.
 */

interface Figures {
  /** The last read could not refresh them. */
  failed: boolean;
  /** They are being read again. */
  reading: boolean;
  /** From a failed read, or a change of the ledger, until a read succeeds. */
  old: boolean;
}

/** What one view shows, for a file with nothing else in it. */
export type ShownFigures = RefObject<Figures>;

/** What the views on screen show. */
const shown = new Set<ShownFigures>();
/** The header says Out of date: someone else has changed the ledger. */
let ledgerChanged = false;
let refreshStarts: ReturnType<typeof setTimeout> | undefined;

const mayBeOld = (figures: Iterable<ShownFigures> = shown) =>
  ledgerChanged || [...figures].some(({ current }) => current.old);

function review() {
  for (const { current: figures } of shown) {
    if (figures.failed || ledgerChanged) figures.old = true;
    else if (!figures.reading) figures.old = false;
  }
  document.documentElement.toggleAttribute("data-refresh-failed", mayBeOld());
}

/** Tells of the figures that a view shows. Returns them for
 * {@link useOutOfDateNotice}. */
export function useShownFigures({
  failed,
  reading,
}: Pick<Figures, "failed" | "reading">) {
  const figures = useRef<Figures>({ failed, reading, old: false });
  useEffect(() => {
    Object.assign(figures.current, { failed, reading });
    shown.add(figures);
    review();
  }, [failed, reading]);
  useEffect(
    () => () => {
      shown.delete(figures);
      review();
    },
    [],
  );
  return figures;
}

/** Tells that the header says Out of date. */
export function useLedgerChanged(changed: boolean) {
  useEffect(() => {
    if (!changed) return;
    clearTimeout(refreshStarts);
    ledgerChanged = true;
    review();
    return () => {
      // A Refresh takes the header's button away before the views know that
      // they are being read, which they do by the next task.
      refreshStarts = setTimeout(() => {
        ledgerChanged = false;
        review();
      });
    };
  }, [changed]);
}

/**
 * What a file with figures from the page has to say about their age. Ask when
 * the file is made. Nothing while no figure is known to be old. Name the
 * figures for a file that holds only those of one view.
 */
export function useOutOfDateNotice() {
  const { t } = useTranslations();
  return useCallback(
    (only?: ShownFigures) =>
      mayBeOld(only && [only])
        ? t("reports.export.outOfDateNotice")
        : undefined,
    [t],
  );
}
