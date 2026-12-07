import { createContext, useMemo, useState } from "react";

interface PeriodDataDisclosureState {
  isOpen: (key: string) => boolean;
  setOpen: (key: string, open: boolean) => void;
}

export const PeriodDataDisclosureContext =
  createContext<PeriodDataDisclosureState | null>(null);

const NONE_OPEN: Readonly<Record<string, boolean>> = {};

/**
 * Each chart's Period data open/closed choice, held by a report that outlives
 * the pending read which unmounts its charts: a table the reader opened
 * reopens with the new rows, and one they closed stays closed (w5/1233, as
 * w4/1106 does for Budget). Keyed by the chart's heading id; another `scope`
 * (ledger, account) starts closed. Nothing is persisted. Provide the result
 * through `PeriodDataDisclosures`; `ChartDataTable` follows it.
 */
export function usePeriodDataDisclosures(
  scope: string,
): PeriodDataDisclosureState {
  const [state, setState] = useState({ scope, open: NONE_OPEN });
  const open = state.scope === scope ? state.open : NONE_OPEN;
  return useMemo(
    () => ({
      isOpen: (key) => open[key] === true,
      setOpen: (key, value) =>
        setState((previous) => ({
          scope,
          open: {
            ...(previous.scope === scope ? previous.open : NONE_OPEN),
            [key]: value,
          },
        })),
    }),
    [open, scope],
  );
}

export const PeriodDataDisclosures = PeriodDataDisclosureContext.Provider;
