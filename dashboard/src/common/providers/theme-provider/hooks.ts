import { useContext } from "react";
import { LedgerPrintContext, ThemeProviderContext } from "./context.ts";

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);

  if (context === undefined)
    throw new Error("useTheme must be used within a ThemeProvider");

  return context;
};

export const useIsDarkTheme = () => {
  const { resolvedTheme } = useTheme();
  const printing = useContext(LedgerPrintContext);
  return !printing && resolvedTheme === "dark";
};
