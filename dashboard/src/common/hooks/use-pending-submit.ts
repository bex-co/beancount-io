import { useEffect, useRef, type BaseSyntheticEvent } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { usePendingAction } from "./use-pending-action";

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
 */
export function usePendingSubmit<T extends FieldValues>(
  form: UseFormReturn<T>,
  onValid: (data: T) => Promise<boolean | void>,
  onPendingChange?: (pending: boolean) => void,
  onAttempt?: () => void,
) {
  const { run, pending } = usePendingAction();
  const refused = useRef<HTMLElement | null>(null);

  const reportPending = useRef(onPendingChange);
  useEffect(() => {
    reportPending.current = onPendingChange;
  }, [onPendingChange]);
  useEffect(() => {
    reportPending.current?.(pending);
  }, [pending]);
  // A form that unmounts mid-write must not leave its dialog locked.
  useEffect(() => () => reportPending.current?.(false), []);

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
      onAttempt?.();
      let written: boolean | void = false;
      await form.handleSubmit(
        async (data) => {
          written = await onValid(data);
        },
        () => {
          refused.current = scope;
        },
      )(event);
      return written;
    });
    if (!submitting) event?.preventDefault();
    await submitting;
  };

  return { submit, pending };
}
