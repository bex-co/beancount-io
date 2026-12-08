import { useMemo } from "react";
import { usesCommandKey } from "@/common/lib/keyboard-shortcuts";

/**
 * Custom hook to detect the user's platform
 * @returns Object with platform detection flags
 */
export function usePlatform() {
  return useMemo(() => {
    const isMac = usesCommandKey();
    const isWindows =
      typeof navigator !== "undefined" && /Win/.test(navigator.platform);
    const isLinux =
      typeof navigator !== "undefined" && /Linux/.test(navigator.platform);

    return {
      isMac,
      isWindows,
      isLinux,
    };
  }, []);
}

/**
 * Whether the platform uses Command for the file editor's shortcut labels.
 */
export function useIsMac(): boolean {
  return usePlatform().isMac;
}
