import {
  useEffect,
  useLayoutEffect,
  useRef,
  type BaseSyntheticEvent,
} from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { usePendingAction } from "./use-pending-action";

/** What is drawn in `place`, a form or the dialog around it, as an `Alert`. */
const messagesIn = (place: HTMLElement) => [
  ...place.querySelectorAll<HTMLElement>('[data-slot="alert"]'),
];

/** Longer than the browser takes to scroll to a field above the keyboard. */
const KEYBOARD_SETTLES_MS = 300;

/**
 * Scrolls to `message`, if it is not in view already. With the focus back in a
 * field, a phone may open its keyboard again and scroll to that field, so the
 * message is brought back once that is over, unless the user has done
 * something since. Returns what stops this.
 */
function showMessage(message: HTMLElement) {
  const show = () => message.scrollIntoView({ block: "nearest" });
  show();
  const waiting = new AbortController();
  const { signal } = waiting;
  let timer: number | undefined;
  const showLater = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(show, KEYBOARD_SETTLES_MS);
  };
  const stop = () => {
    window.clearTimeout(timer);
    waiting.abort();
  };
  window.visualViewport?.addEventListener("resize", showLater, { signal });
  for (const type of ["pointerdown", "touchstart", "wheel", "keydown"]) {
    window.addEventListener(type, stop, { signal, capture: true });
  }
  return stop;
}

/**
 * One in-flight submission per entry form: New Entry's (w4/m33) and Accounts'
 * Open Account (w4/284).
 *
 * react-hook-form runs every `handleSubmit` call it is given, so a disabled
 * button alone does not stop Cmd/Ctrl+Enter or a second Enter from sending
 * the entry again. `submit` refuses while a write is pending, and `pending`
 * locks the form's fields so no edit is accepted that the success reset would
 * then discard. The lock lifts when the write settles, success or failure;
 * a failure keeps the draft for a retry. `onPendingChange` lets the dialog
 * hold its tabs and dismissal for the same window.
 *
 * `onValid` resolves `true` once the entry is written. Anything else — a
 * refusal, a failed request — is a failure, and the control that submitted
 * gets focus back for the retry (w4/m42).
 *
 * `onAttempt` runs as each attempt starts, before the field check, so a form
 * clears what its last attempt reported even when the check refuses this one:
 * a "Connection problem" must not stay above a draft that sent nothing
 * (w3-routine/682). An attempt refused because a write is pending is not a new one.
 *
 * When the field check refuses an attempt, focus goes to the first field it
 * marked once the lock lifts. react-hook-form holds no ref to focus a
 * combobox by, its own try comes while the fieldset is disabled, which a
 * browser ignores, and the handback would then return focus to the button,
 * away from the field to fix (w5/1300, w5/1473).
 *
 * The message of a failure stands where the form draws it, often above fields
 * that reach past a phone's screen. So an `Alert` that the attempt left in the
 * form or its dialog is scrolled into view, while the focus stays where the
 * handback put it (w31-routine/786).
 */
export function usePendingSubmit<T extends FieldValues>(
  form: UseFormReturn<T>,
  onValid: (data: T) => Promise<boolean | void>,
  onPendingChange?: (pending: boolean) => void,
  onAttempt?: () => void,
) {
  const { run, pending } = usePendingAction();
  const refused = useRef<HTMLElement | null>(null);
  const failed = useRef<{ place: HTMLElement; before: HTMLElement[] } | null>(
    null,
  );

  const reportPending = useRef(onPendingChange);
  useEffect(() => {
    reportPending.current = onPendingChange;
  }, [onPendingChange]);
  useEffect(() => {
    reportPending.current?.(pending);
  }, [pending]);
  // A form that unmounts mid-write must not leave its dialog locked.
  useEffect(() => () => reportPending.current?.(false), []);

  // After the handback, which scrolls to the control that gets the focus.
  useLayoutEffect(() => {
    const attempt = failed.current;
    if (pending || !attempt) return;
    failed.current = null;
    const { place, before } = attempt;
    // Not when the user has gone on to something else on the page.
    const focus = document.activeElement;
    if (!place.contains(focus) && !focus?.contains(place)) return;
    const message = messagesIn(place).find((shown) => !before.includes(shown));
    return message && showMessage(message);
  }, [pending]);

  // After the handback: passive effects run once layout effects are done.
  useEffect(() => {
    const scope = refused.current;
    if (pending || !scope) return;
    refused.current = null;
    scope
      .querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)')
      ?.focus();
  }, [pending]);

  const submit = async (event?: BaseSyntheticEvent) => {
    const scope = event?.target instanceof HTMLElement ? event.target : null;
    const submitting = run(async () => {
      const place = scope?.closest<HTMLElement>('[role="dialog"]') ?? scope;
      const before = place ? messagesIn(place) : [];
      onAttempt?.();
      let written: boolean | void = false;
      try {
        await form.handleSubmit(
          async (data) => {
            written = await onValid(data);
          },
          () => {
            refused.current = scope;
          },
        )(event);
      } finally {
        if (place && !written) failed.current = { place, before };
      }
      return written;
    });
    if (!submitting) event?.preventDefault();
    await submitting;
  };

  return { submit, pending };
}
