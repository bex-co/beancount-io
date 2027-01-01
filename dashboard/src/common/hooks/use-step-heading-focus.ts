import { useEffect, useRef } from "react";

/** When a step replaces its controls, move focus to the new step's heading. */
export function useStepHeadingFocus(step: string) {
  const container = useRef<HTMLDivElement>(null);
  const previousStep = useRef(step);
  // Not a layout effect: a question that closes with this step would take the
  // focus back (w31-routine/746).
  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    container.current?.querySelector<HTMLElement>('h2[tabindex="-1"]')?.focus();
  }, [step]);
  return container;
}
