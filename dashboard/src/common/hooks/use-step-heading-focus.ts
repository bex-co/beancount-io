import { useLayoutEffect, useRef } from "react";

/** When a step replaces its controls, move focus to the new step's heading. */
export function useStepHeadingFocus(step: string) {
  const container = useRef<HTMLDivElement>(null);
  const previousStep = useRef(step);
  useLayoutEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    container.current?.querySelector<HTMLElement>('h2[tabindex="-1"]')?.focus();
  }, [step]);
  return container;
}
