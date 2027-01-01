import { useEffect, useRef, type RefObject } from "react";
import { toast } from "sonner";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useShownFigures } from "@/common/hooks/use-out-of-date-notice";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";

const REFRESH_FAILED_TOAST = "ledger-refresh-failed";
/** The next toast waits this long for the last one to leave. sonner takes
 * 200 ms and two frames, which a busy browser can stretch. */
const TOAST_CLOSE_MS = 300;

interface View {
  /** Why its last read failed, if it did. */
  error: unknown;
  retry: () => void;
  label: string;
  /** The toast stays until this view's read succeeds or the view leaves. */
  stay: boolean;
  /** When the toast that was closed last has left the screen. */
  toastClosedAt: number;
}

/** The views on screen: one Try again repeats the read of each that failed. */
const views = new Set<RefObject<View>>();
/** How many toasts have closed. It is part of the next one's id: sonner loses a
 * toast that is raised under the id of one that is still closing. */
let closedToasts = 0;
/** The toast's id while it stays until {@link closeSettledToast}. */
let staying: ReturnType<typeof toast.error> | undefined;

/** Notes that the toast is closing. */
function toastCloses() {
  staying = undefined;
  closedToasts++;
  const toastClosedAt = Date.now() + TOAST_CLOSE_MS;
  for (const { current: view } of views) view.toastClosedAt = toastClosedAt;
}

function retryFailedReads() {
  // sonner closes the toast itself.
  toastCloses();
  for (const { current: view } of [...views]) if (view.error) view.retry();
}

/** The reads it stays for are being read again, or their views have left. */
function closeSettledToast() {
  if (staying === undefined) return;
  if ([...views].some(({ current }) => current.stay && current.error)) return;
  toast.dismiss(staying);
  toastCloses();
}

/**
 * Report a failed refetch of content a view keeps showing, with Try again.
 * The ledger page and its open file can both fail on one Out of date →
 * Refresh; each keeps what it already shows rather than an error page, and
 * they share one toast (w4/m46). Its Try again repeats every read that has
 * failed, unless its view has left the page or has read successfully since
 * (w31-routine/694).
 *
 * It stays until then, however long the connection is gone: on most pages
 * nothing else says that what they show is old (w31-routine/m3). Pass
 * `stay: false` for a read around the pages, as the ledger's layout, its
 * sidebar and the header's filter options do. It is still there on the next
 * page, which may be fine, so its toast closes after the usual time and does
 * not hold that of a page the reader has left (w31-routine/699).
 *
 * The toast goes when the read is tried again. A printout and a file go on
 * saying that the figures may be old until it has succeeded, so pass
 * `reading` while the view shows them and reads them again. Returns the
 * view's figures, for a file that holds no others (`useOutOfDateNotice`).
 */
export function useRefreshFailedToast(
  error: unknown,
  retry: () => void,
  { stay = true, reading = false } = {},
) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const label = t("common.tryAgain");
  // The latest label and retry, without re-raising the toast every render.
  const latest = useRef<View>({ error, retry, label, stay, toastClosedAt: 0 });
  useEffect(() => {
    Object.assign(latest.current, { error, retry, label, stay });
  });
  useEffect(() => {
    views.add(latest);
    return () => void views.delete(latest);
  }, []);
  const figures = useShownFigures({
    failed: stay && Boolean(error),
    reading: stay && reading,
  });
  useEffect(() => {
    if (!error || isDraftSessionError(error)) return;
    const raise = () => {
      const id = toast.error(formatError(error), {
        id: `${REFRESH_FAILED_TOAST}-${closedToasts}`,
        // Always set: sonner would go on using that of the last toast raised
        // under this id, also when that one has closed.
        duration: stay || staying !== undefined ? Infinity : undefined,
        action: { label: latest.current.label, onClick: retryFailedReads },
      });
      if (stay) staying = id;
    };
    const closing = latest.current.toastClosedAt - Date.now();
    const timer = closing > 0 ? setTimeout(raise, closing) : undefined;
    let over = false;
    // Once the effects of this render have run: if it changed sonner's list of
    // toasts too, sonner does not listen until then, and loses the toast.
    if (!timer) queueMicrotask(() => over || raise());
    return () => {
      over = true;
      clearTimeout(timer);
      // Once every view has noted what this render changed.
      queueMicrotask(closeSettledToast);
    };
  }, [error, formatError, stay]);
  return figures;
}
