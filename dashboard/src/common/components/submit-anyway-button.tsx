import type { ReactNode } from "react";
import { Button } from "@/common/components/ui/button";

interface SubmitAnywayButtonProps {
  /** Takes the user's answer. The form is then submitted. */
  onAnswer: () => void;
  /** Whether the form cannot be submitted as it is. */
  disabled?: boolean;
  children: ReactNode;
}

/**
 * Inside a form, below a message that says why it was not saved: the answer
 * that saves it all the same.
 */
export function SubmitAnywayButton({
  onAnswer,
  disabled,
  children,
}: SubmitAnywayButtonProps) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-auto min-h-8 shrink whitespace-normal pointer-coarse:min-h-11"
      disabled={disabled}
      onClick={({ currentTarget: { form } }) => {
        // A number that the browser refuses leaves the question open.
        if (!form?.reportValidity()) return;
        onAnswer();
        // This button goes with the question; the focus comes back to
        // the one that saves.
        form.querySelector<HTMLElement>('[type="submit"]')?.focus();
        form.requestSubmit();
      }}
    >
      {children}
    </Button>
  );
}
