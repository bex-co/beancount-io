import { useEffect, useRef, type RefObject } from "react";
import { toast } from "sonner";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";

const REFRESH_FAILED_TOAST = "ledger-refresh-failed";
/** sonner loses a toast that is raised again under its id while it closes,
 * which takes 200 ms and two frames. */
const TOAST_CLOSE_MS = 300;

interface View {
  /** Why its last read failed, if it did. */
  error: unknown;
  retry: () => void;
  label: string;
  /** When the toast that was closed last has left the screen. */
  toastClosedAt: number;
}

/** The views on screen: one Try again repeats the read of each that failed. */
const views = new Set<RefObject<View>>();
/** The toast is up and stays until {@link closeSettledToast}. */
let staying = false;

/** Notes that the toast is closing. */
function toastCloses() {
  staying = false;
  const toastClosedAt = Date.now() + TOAST_CLOSE_MS;
  for (const { current: view } of views) view.toastClosedAt = toastClosedAt;
}

function retryFailedReads() {
  // sonner closes the toast itself.
  toastCloses();
  for (const { current: view } of [...views]) if (view.error) view.retry();
}

/** The reads that failed are being read again, or their views have left. */
function closeSettledToast() {
  if (!staying || [...views].some(({ current }) => current.error)) return;
  toastCloses();
  toast.dismiss(REFRESH_FAILED_TOAST);
}

/**
 * Report a failed refetch of content a view keeps showing, with Try again.
 * The ledger page and its open file can both fail on one Out of date →
 * Refresh; each keeps what it already shows rather than an error page, and
 * they share one toast (w4/m46). Its Try again repeats every read that has
 * failed, unless its view has left the page or has read successfully since
 * (w31-routine/694).
 *
 * `stay`: the toast is all that says that the figures on screen are old, so
 * it stays until then, however long the connection is gone (w31-routine/m3).
 */
export function useRefreshFailedToast(
  error: unknown,
  retry: () => void,
  { stay = false } = {},
) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const label = t("common.tryAgain");
  // The latest label and retry, without re-raising the toast every render.
  const latest = useRef<View>({ error, retry, label, toastClosedAt: 0 });
  useEffect(() => {
    Object.assign(latest.current, { error, retry, label });
  });
  useEffect(() => {
    views.add(latest);
    return () => void views.delete(latest);
  }, []);
  useEffect(() => {
    if (!error || isDraftSessionError(error)) return;
    const raise = () => {
      if (stay) staying = true;
      toast.error(formatError(error), {
        id: REFRESH_FAILED_TOAST,
        ...(stay && { duration: Infinity }),
        action: { label: latest.current.label, onClick: retryFailedReads },
      });
    };
    const closing = latest.current.toastClosedAt - Date.now();
    const timer = closing > 0 ? setTimeout(raise, closing) : undefined;
    if (!timer) raise();
    return () => {
      clearTimeout(timer);
      // Once every view has noted what this render changed.
      queueMicrotask(closeSettledToast);
    };
  }, [error, formatError, stay]);
}
