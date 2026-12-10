import { useContext, useEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useMediaQuery } from "@/common/hooks/use-media-query";
import { LedgerPrintContext, ThemeProviderContext } from "./context";

export function LedgerPrintAppearance({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useContext(ThemeProviderContext);
  const printMedia = useMediaQuery("print");
  const [nativePrint, setNativePrint] = useState(false);

  useEffect(() => {
    // The browser can capture the canvases as soon as beforeprint returns.
    const beforePrint = () => flushSync(() => setNativePrint(true));
    const afterPrint = () => flushSync(() => setNativePrint(false));
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
    return () => {
      window.removeEventListener("beforeprint", beforePrint);
      window.removeEventListener("afterprint", afterPrint);
    };
  }, []);

  return (
    <LedgerPrintContext.Provider
      value={resolvedTheme === "dark" && (nativePrint || printMedia)}
    >
      {children}
    </LedgerPrintContext.Provider>
  );
}
