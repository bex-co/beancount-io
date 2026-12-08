import type { HistoryState, ParsedLocation } from "@tanstack/react-router";

declare module "@tanstack/react-router" {
  interface HistoryState {
    listScrollKey?: string;
    profileListScrollKey?: string;
  }
}

/** A same-page replacement can keep the scroll record for its original entry. */
export function keepListScrollKey(
  previous: ParsedLocation["state"],
): HistoryState {
  return {
    listScrollKey:
      previous.listScrollKey ??
      previous.profileListScrollKey ??
      previous.__TSR_key,
  };
}

export function getScrollRestorationKey({
  pathname,
  state,
  href,
}: ParsedLocation): string {
  const profile = /^\/ledger\/[^/]+\/?$/.test(pathname);
  const accountJournal = /^\/ledger\/[^/]+\/[^/]+\/account\/[^/]+\/?$/.test(
    pathname,
  );
  const listKey = profile || accountJournal ? state.listScrollKey : undefined;
  const profileKey = profile ? state.profileListScrollKey : undefined;
  return listKey || profileKey || state.__TSR_key || href;
}
