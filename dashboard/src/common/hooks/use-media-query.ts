import { useCallback, useSyncExternalStore } from "react";

/**
 * Whether the screen matches a CSS media query, kept up to date. False on the
 * server and where the browser cannot say.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener?.("change", onChange);
      return () => list?.removeEventListener?.("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(query)?.matches ?? false,
    () => false,
  );
}

/**
 * Whether the main pointer is a mouse or trackpad. False for touch, where
 * focusing a text field also brings up the keyboard.
 */
export function useFinePointer(): boolean {
  return useMediaQuery("(hover: hover) and (pointer: fine)");
}
