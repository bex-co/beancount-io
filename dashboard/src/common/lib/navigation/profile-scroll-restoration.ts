import type { ParsedLocation } from "@tanstack/react-router";

declare module "@tanstack/react-router" {
  interface HistoryState {
    profileListScrollKey?: string;
  }
}

export function getScrollRestorationKey({
  pathname,
  state,
  href,
}: ParsedLocation): string {
  // Only list updates on a profile opt in to retaining a previous entry key.
  const profileKey = /^\/ledger\/[^/]+\/?$/.test(pathname)
    ? state.profileListScrollKey
    : undefined;
  return profileKey || state.__TSR_key || href;
}
