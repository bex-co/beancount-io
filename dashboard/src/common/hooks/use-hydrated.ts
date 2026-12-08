import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False while the server renders and while the browser hydrates that markup,
 * true from the next render on (and at once in a render that is not a
 * hydration). For output the two sides compute differently, such as a time in
 * the reader's zone: render the server's form first, then the reader's.
 * Credential forms also use this to stay inert until they can submit through
 * the client: a server-rendered `<form>` with no handler still submits
 * natively, and the default GET would put every field in the URL.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
