export type ToastType = "success" | "error" | "text" | "loading";

export interface ToastMessage {
  id: string;
  message: string;
  type: ToastType;
  duration?: number;
}

/** How long a toast stays up when its caller does not say. */
export const DEFAULT_TOAST_DURATION = 2000;

/** The longest an error toast stays up to be read (w21/001). */
export const MAX_ERROR_TOAST_DURATION = 8000;

/**
 * How long a toast stays up, or null until its caller dismisses it. A missing
 * (or zero) duration falls back to the default, and an error toast gets reading
 * time on top — about 60 ms a character, capped — so a sentence-long refusal is
 * still up when the user gets to its end (w21/001).
 *
 * A "loading" toast says that work is in progress, and `runLedgerWrite`
 * dismisses it when that work ends. The default two seconds, and then a cap of
 * 60, hid "Saving…" while the form still waited for a slow write (w21/299,
 * w23-routine/552). A caller whose work might never end names a duration.
 */
export const toastDuration = (
  message: Omit<ToastMessage, "id">,
): number | null =>
  message.duration ||
  (message.type === "error"
    ? Math.min(
        MAX_ERROR_TOAST_DURATION,
        DEFAULT_TOAST_DURATION + 60 * message.message.length,
      )
    : message.type === "loading"
      ? null
      : DEFAULT_TOAST_DURATION);

/** Queue a toast after the ones already showing. */
export const withToast = (
  messages: ToastMessage[],
  message: ToastMessage,
): ToastMessage[] => [...messages, message];

/** Dismiss one toast, leaving the rest in order. */
export const withoutToast = (
  messages: ToastMessage[],
  id: string,
): ToastMessage[] => messages.filter((message) => message.id !== id);

/**
 * The toast context a component reads, or an error when none is mounted. The
 * context defaults to null so a component rendered outside `ToastProvider`
 * fails loudly instead of receiving a `showToast` that silently does nothing.
 */
export function requireToastContext<T>(context: T | null): T {
  if (context === null) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return context;
}
