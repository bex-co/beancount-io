import type { HistoryState } from "@tanstack/react-router";

declare module "@tanstack/react-router" {
  interface HistoryState {
    statementBranchKey?: string;
  }
}

/**
 * History state for a replace on a page that may hold statement branch
 * choices: the replacing entry keeps the key the choices are stored under.
 * TanStack gives a replaced entry a new key, and once its stack index is NaN
 * (w6/m14) a new key reads alike for a replace and a step through history,
 * so `StatementBranchChoices` can tell the two apart only by this key. An
 * entry whose state the router emptied has no key at all: it gets `madeKey`.
 *
 * The scroll keys (`list-scroll-restoration.ts`) stay too, since a state
 * function's result replaces the entry's whole state. Each key is named: a
 * spread of the previous state would hand the router back its own `__TSR_`
 * keys, which can drop the stack index from the live entry.
 */
export function keepStatementBranchKey(
  {
    statementBranchKey,
    listScrollKey,
    profileListScrollKey,
    __TSR_key,
  }: HistoryState & { __TSR_key?: string },
  madeKey = newStatementBranchKey(),
): HistoryState {
  return {
    statementBranchKey: statementBranchKey ?? __TSR_key ?? madeKey,
    ...(listScrollKey === undefined ? {} : { listScrollKey }),
    ...(profileListScrollKey === undefined ? {} : { profileListScrollKey }),
  };
}

/** Made as TanStack makes its keys: `randomUUID` needs HTTPS, self-hosts may not have it. */
export const newStatementBranchKey = () =>
  (Math.random() + 1).toString(36).substring(2);
