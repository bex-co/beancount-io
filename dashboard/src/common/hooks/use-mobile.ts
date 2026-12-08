import * as React from "react";
import { getUserAgent } from "@/common/lib/user-agent";

export const MOBILE_BREAKPOINT = 768;

const MOBILE_UA_REGEX =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i;

function detectMobileFromUA(): boolean {
  return MOBILE_UA_REGEX.test(getUserAgent());
}

/** Below a Tailwind breakpoint, expressed in pixels at a 16px font size. */
export function useIsMobile(breakpoint = MOBILE_BREAKPOINT) {
  const [isMobile, setIsMobile] = React.useState<boolean>(detectMobileFromUA);

  React.useEffect(() => {
    // Without matchMedia (some test environments) the width alone decides.
    if (typeof window.matchMedia !== "function") {
      setIsMobile(window.innerWidth < breakpoint);
      return;
    }
    // Media-query rem units use the browser's font setting, like Tailwind.
    const media = window.matchMedia(`(min-width: ${breakpoint / 16}rem)`);
    const update = () => setIsMobile(!media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, [breakpoint]);

  return isMobile;
}
