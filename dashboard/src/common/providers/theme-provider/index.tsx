import { useEffect, useMemo, useState } from "react";
import { useMediaQuery } from "@/common/hooks/use-media-query";
import { ThemeProviderContext } from "./context.ts";
import type { ResolvedTheme, Theme } from "./type.ts";
import {
  getSystemTheme,
  subscribeSystemTheme,
  THEME_STORAGE_KEY,
} from "./utils.ts";

type ThemeProviderProps = {
  children: React.ReactNode;
  defaultTheme?: Theme;
  storageKey?: string;
};

const isValidTheme = (value: string | null): value is Theme => {
  return value !== null && ["dark", "light", "system"].includes(value);
};

const getThemeFromQuery = (): Theme | null => {
  if (typeof window === "undefined") return null; // SSR guard
  const params = new URLSearchParams(window.location.search);
  const themeParam = params.get("theme");
  if (isValidTheme(themeParam)) {
    return themeParam;
  }
  return null;
};

const getThemeFromStorage = (storageKey: string): Theme | null => {
  if (typeof window === "undefined") return null; // SSR guard
  let storedTheme: string | null;
  try {
    // Reading `localStorage` itself throws a SecurityError when the browser
    // blocks site data (or third-party cookies, inside an embed's iframe).
    storedTheme = localStorage.getItem(storageKey);
  } catch {
    return null;
  }
  return isValidTheme(storedTheme) ? storedTheme : null;
};

export function ThemeProvider({
  children,
  defaultTheme = "system",
  storageKey = THEME_STORAGE_KEY,
  ...props
}: ThemeProviderProps) {
  // Track hydration state to prevent hydration mismatch
  const [isHydrated, setIsHydrated] = useState(false);

  // Get initial theme - prefer SSR-injected theme over defaultTheme
  const getInitialTheme = (): Theme => {
    // In SSR, always use defaultTheme
    if (typeof window === "undefined") {
      return defaultTheme;
    }

    // In browser, check if SSR injected theme
    if (window.__THEME__) {
      return window.__THEME__; // SSR theme is "light" or "dark", safe to use as Theme
    }

    // Fallback to defaultTheme
    return defaultTheme;
  };

  // Always start with defaultTheme to match server-side rendering
  // This prevents hydration mismatch
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(getSystemTheme);
  const forcedColors = useMediaQuery("(forced-colors: active)");

  // After hydration, load the saved theme (URL query param > localStorage >
  // defaultTheme) and mark as hydrated in the same effect, so React applies
  // both in one render. Split, the render in between would apply the system
  // theme to <html> and flash it over the class the inline script set (w5/1298).
  useEffect(() => {
    const savedTheme = getThemeFromQuery() ?? getThemeFromStorage(storageKey);
    if (savedTheme) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Intentional theme loading after hydration
      setTheme(savedTheme);
    }
    setIsHydrated(true);
  }, [storageKey]);

  useEffect(() => {
    const syncTheme = (event: StorageEvent) => {
      if (event.key !== storageKey && event.key !== null) return;
      if (getThemeFromQuery()) return;
      try {
        if (event.storageArea && event.storageArea !== localStorage) return;
      } catch {
        return;
      }
      // Read the latest value in case another tab made a more recent choice.
      setTheme(getThemeFromStorage(storageKey) ?? defaultTheme);
    };
    window.addEventListener("storage", syncTheme);
    return () => window.removeEventListener("storage", syncTheme);
  }, [defaultTheme, storageKey]);

  // Track the system palette for the System preference and forced colors.
  useEffect(() => {
    if (!isHydrated) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Seeds the subscription below with the current value; the alternative (lazy useState initializer) would read matchMedia during render
    setSystemTheme(getSystemTheme());
    return subscribeSystemTheme(setSystemTheme);
  }, [isHydrated]);

  // Canvas colors must match the system palette used by the surrounding UI.
  const resolvedTheme: ResolvedTheme =
    forcedColors || theme === "system" ? systemTheme : theme;

  // Apply theme to DOM by adding/removing class on <html> element
  // ONLY apply after hydration to prevent mismatch
  useEffect(() => {
    if (!isHydrated) return; // Wait for hydration to complete

    const root = window.document.documentElement;

    // Detect currently applied theme from DOM class
    const currentClass = root.classList.contains("dark")
      ? "dark"
      : root.classList.contains("light")
        ? "light"
        : null;

    // Only update DOM if theme actually changed (prevents unnecessary reflows)
    if (currentClass !== resolvedTheme) {
      root.classList.remove("light", "dark");
      root.classList.add(resolvedTheme);
    }
  }, [resolvedTheme, isHydrated]);

  const value = useMemo(
    () => ({
      theme,
      resolvedTheme,
      setTheme: (next: Theme) => {
        try {
          localStorage.setItem(storageKey, next);
        } catch {
          // Storage is blocked: the theme still changes, it just isn't
          // remembered after a reload.
        }

        // Sync theme to cookie for SSR theme detection
        // This ensures server can detect theme on next request
        // Cookie expires in 1 year (same as typical localStorage behavior)
        try {
          document.cookie = `vite-ui-theme=${next}; path=/; max-age=31536000; SameSite=Lax`;
        } catch {
          // Ignore cookie errors (incognito mode, etc.)
        }

        setTheme(next);
      },
    }),
    [theme, resolvedTheme, storageKey],
  );

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}

/* eslint-disable-next-line react-refresh/only-export-components */
export { useTheme, useIsDarkTheme } from "./hooks.ts";
