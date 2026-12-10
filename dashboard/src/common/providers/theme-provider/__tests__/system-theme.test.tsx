import { render, screen, act } from "@testing-library/react";
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import themeScript from "@/common/components/document/theme-script.js.txt?raw";
import { blockLocalStorage } from "@/test/blocked-storage";
import { ThemeProvider, useIsDarkTheme, useTheme } from "../index";
import { THEME_STORAGE_KEY } from "../utils";

type MediaListener = (event: MediaQueryListEvent) => void;

function mockMediaQuery(query: string, initialMatch: boolean) {
  const listeners = new Set<MediaListener>();
  const media = {
    matches: initialMatch,
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: MediaListener) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: MediaListener) => {
      listeners.delete(listener);
    },
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  };
  return {
    media,
    setMatches(next: boolean) {
      media.matches = next;
      const event = { matches: next, media: query } as MediaQueryListEvent;
      for (const listener of listeners) {
        listener(event);
      }
    },
    listenerCount: () => listeners.size,
  };
}

function installMatchMedia(initialDark: boolean, initialForcedColors = false) {
  const dark = mockMediaQuery("(prefers-color-scheme: dark)", initialDark);
  const forced = mockMediaQuery("(forced-colors: active)", initialForcedColors);
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) =>
      query === forced.media.media ? forced.media : dark.media,
    ),
  });
  return {
    setDark: dark.setMatches,
    setForcedColors: forced.setMatches,
    listenerCount: dark.listenerCount,
    forcedListenerCount: forced.listenerCount,
  };
}

function Probe() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const isDark = useIsDarkTheme();
  return (
    <div>
      <span data-testid="pref">{theme}</span>
      <span data-testid="resolved">{resolvedTheme}</span>
      <span data-testid="is-dark">{String(isDark)}</span>
      <button type="button" onClick={() => setTheme("dark")}>
        pick-dark
      </button>
    </div>
  );
}

describe("ThemeProvider system appearance", () => {
  const storageKey = "vite-ui-theme-test";

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove("light", "dark");
    delete window.__THEME__;
  });

  afterEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove("light", "dark");
  });

  it("updates the root class and hook consumers when prefers-color-scheme changes", async () => {
    const media = installMatchMedia(false);
    localStorage.setItem(storageKey, "system");

    render(
      <ThemeProvider storageKey={storageKey} defaultTheme="system">
        <Probe />
      </ThemeProvider>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId("pref")).toHaveTextContent("system");
    expect(screen.getByTestId("resolved")).toHaveTextContent("light");
    expect(document.documentElement.classList.contains("light")).toBe(true);

    await act(async () => {
      media.setDark(true);
    });

    expect(screen.getByTestId("pref")).toHaveTextContent("system");
    expect(screen.getByTestId("resolved")).toHaveTextContent("dark");
    expect(screen.getByTestId("is-dark")).toHaveTextContent("true");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    await act(async () => {
      media.setDark(false);
    });

    expect(screen.getByTestId("resolved")).toHaveTextContent("light");
    expect(document.documentElement.classList.contains("light")).toBe(true);
  });

  it("ignores color-scheme events while an explicit theme is selected", async () => {
    const media = installMatchMedia(false);
    localStorage.setItem(storageKey, "light");

    render(
      <ThemeProvider storageKey={storageKey} defaultTheme="light">
        <Probe />
      </ThemeProvider>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId("resolved")).toHaveTextContent("light");

    await act(async () => {
      media.setDark(true);
    });

    expect(screen.getByTestId("pref")).toHaveTextContent("light");
    expect(screen.getByTestId("resolved")).toHaveTextContent("light");
    expect(document.documentElement.classList.contains("light")).toBe(true);
  });

  it("removes the media listener on unmount", async () => {
    const media = installMatchMedia(true);
    const view = render(
      <ThemeProvider storageKey={storageKey} defaultTheme="system">
        <Probe />
      </ThemeProvider>,
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(media.listenerCount()).toBe(1);

    view.unmount();
    expect(media.listenerCount()).toBe(0);
  });
});

/**
 * Records every class `<html>` takes from now on. Call the returned function
 * to stop and get them in order.
 */
function recordRootClasses(): () => string[] {
  const root = document.documentElement;
  const records: MutationRecord[] = [];
  const observer = new MutationObserver((batch) => records.push(...batch));
  observer.observe(root, {
    attributes: true,
    attributeFilter: ["class"],
    attributeOldValue: true,
  });
  return () => {
    records.push(...observer.takeRecords());
    observer.disconnect();
    // The class after each change: the next change's old value, and the
    // current class after the last one.
    return records.map((_, index) =>
      index + 1 < records.length
        ? (records[index + 1].oldValue ?? "")
        : root.className,
    );
  };
}

// The inline script sets the saved theme's class before the first paint; the
// provider must keep it while it loads instead of applying the system theme
// for a render (w5/1298).
describe("ThemeProvider on page load", () => {
  beforeEach(() => {
    // The global setup's `localStorage` mock never returns what was set.
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, String(value)),
      removeItem: (key: string) => items.delete(key),
      clear: () => items.clear(),
    });
    document.documentElement.classList.remove("light", "dark");
    delete window.__THEME__;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(window.history.state, "", "/");
    document.documentElement.classList.remove("light", "dark");
  });

  async function loadPage({
    systemDark,
    saved,
    query,
    serverTheme,
  }: {
    systemDark: boolean;
    saved?: string;
    query?: string;
    serverTheme?: "light" | "dark";
  }) {
    installMatchMedia(systemDark);
    if (serverTheme) window.__THEME__ = serverTheme;
    if (saved) localStorage.setItem(THEME_STORAGE_KEY, saved);
    if (query) window.history.replaceState(window.history.state, "", query);
    new Function(themeScript)();
    const firstPaint = document.documentElement.className;

    const stopRecording = recordRootClasses();
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    return { firstPaint, changes: stopRecording() };
  }

  it.each([
    { name: "Dark saved, light system", systemDark: false, saved: "dark" },
    { name: "Light saved, dark system", systemDark: true, saved: "light" },
    {
      name: "?theme=dark, light system",
      systemDark: false,
      query: "/?theme=dark",
    },
    {
      name: "?theme=light, dark system",
      systemDark: true,
      query: "/?theme=light",
    },
  ])("keeps the class unchanged: $name", async (scenario) => {
    const expected = scenario.saved ?? scenario.query?.split("=")[1];
    const { firstPaint, changes } = await loadPage(scenario);

    expect(firstPaint).toBe(expected);
    expect(changes).toEqual([]);
    expect(screen.getByTestId("pref")).toHaveTextContent(expected!);
    expect(screen.getByTestId("resolved")).toHaveTextContent(expected!);
  });

  it("lets ?theme= win over the saved theme without showing the saved one", async () => {
    const { firstPaint, changes } = await loadPage({
      systemDark: false,
      saved: "light",
      query: "/?theme=dark",
    });

    expect(firstPaint).toBe("dark");
    expect(changes).toEqual([]);
    expect(screen.getByTestId("pref")).toHaveTextContent("dark");
  });

  it.each([
    { saved: "dark", systemDark: false, expected: "light" },
    { saved: "light", systemDark: true, expected: "dark" },
  ])("paints System first with $saved saved", async (scenario) => {
    const { firstPaint, changes } = await loadPage({
      ...scenario,
      query: "/?theme=system",
    });

    expect(firstPaint).toBe(scenario.expected);
    expect(changes).toEqual([]);
    expect(screen.getByTestId("pref")).toHaveTextContent("system");
    expect(screen.getByTestId("resolved")).toHaveTextContent(scenario.expected);
  });

  it.each([
    { name: "saved preference", saved: "dark", expected: "dark" },
    { name: "System query", query: "/?theme=system", expected: "dark" },
    { name: "server fallback", expected: "light" },
  ])("resolves an injected light theme with $name", async (scenario) => {
    const { firstPaint, changes } = await loadPage({
      ...scenario,
      systemDark: true,
      serverTheme: "light",
    });

    expect(firstPaint).toBe(scenario.expected);
    expect(changes).toEqual([]);
    expect(screen.getByTestId("resolved")).toHaveTextContent(scenario.expected);
  });

  it.each([
    { name: "nothing saved", saved: undefined },
    { name: "System saved", saved: "system" },
  ])("keeps following the system theme: $name", async ({ saved }) => {
    const { firstPaint, changes } = await loadPage({ systemDark: true, saved });

    expect(firstPaint).toBe("dark");
    expect(changes).toEqual([]);
    expect(screen.getByTestId("pref")).toHaveTextContent("system");
    expect(screen.getByTestId("resolved")).toHaveTextContent("dark");
  });

  it.each([
    { saved: "light", systemDark: true, expected: "dark" },
    { saved: "dark", systemDark: false, expected: "light" },
  ])(
    "applies the OS palette in forced colors with $saved saved",
    async ({ saved, systemDark, expected }) => {
      const media = installMatchMedia(systemDark, true);
      localStorage.setItem(THEME_STORAGE_KEY, saved);
      const view = render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );

      expect(screen.getByTestId("pref")).toHaveTextContent(saved);
      expect(screen.getByTestId("resolved")).toHaveTextContent(expected);
      expect(document.documentElement).toHaveClass(expected);

      await act(async () => media.setForcedColors(false));
      expect(screen.getByTestId("resolved")).toHaveTextContent(saved);
      expect(document.documentElement).toHaveClass(saved);

      await act(async () => media.setForcedColors(true));
      expect(screen.getByTestId("resolved")).toHaveTextContent(expected);
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe(saved);

      view.unmount();
      expect(media.forcedListenerCount()).toBe(0);
    },
  );

  it("keeps the current theme in step with other tabs' local storage", async () => {
    await loadPage({ systemDark: false, saved: "light" });

    await act(async () => {
      localStorage.setItem(THEME_STORAGE_KEY, "dark");
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: THEME_STORAGE_KEY,
          newValue: "dark",
        }),
      );
    });
    expect(screen.getByTestId("pref")).toHaveTextContent("dark");
    expect(screen.getByTestId("resolved")).toHaveTextContent("dark");
    expect(document.documentElement).toHaveClass("dark");

    await act(async () => {
      localStorage.setItem(THEME_STORAGE_KEY, "light");
      window.dispatchEvent(new StorageEvent("storage", { key: "another-key" }));
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: THEME_STORAGE_KEY,
          newValue: "light",
          storageArea: sessionStorage,
        }),
      );
    });
    expect(screen.getByTestId("pref")).toHaveTextContent("dark");

    await act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: THEME_STORAGE_KEY,
          newValue: "dark",
        }),
      );
    });
    expect(screen.getByTestId("pref")).toHaveTextContent("light");
  });

  it.each(["removed", "invalid", "cleared"] as const)(
    "restores the default theme when storage is %s",
    async (change) => {
      await loadPage({ systemDark: false, saved: "dark" });

      await act(async () => {
        const value = change === "invalid" ? "invalid" : null;
        if (value) localStorage.setItem(THEME_STORAGE_KEY, value);
        else localStorage.removeItem(THEME_STORAGE_KEY);
        window.dispatchEvent(
          new StorageEvent("storage", {
            key: change === "cleared" ? null : THEME_STORAGE_KEY,
            newValue: value,
          }),
        );
      });
      expect(screen.getByTestId("pref")).toHaveTextContent("system");
      expect(document.documentElement).toHaveClass("light");
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe(
        change === "invalid" ? "invalid" : null,
      );
    },
  );

  it("keeps a theme from the URL when another tab writes a preference", async () => {
    await loadPage({ systemDark: true, query: "/?theme=light" });

    await act(async () => {
      localStorage.setItem(THEME_STORAGE_KEY, "dark");
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: THEME_STORAGE_KEY,
          newValue: "dark",
        }),
      );
    });
    expect(screen.getByTestId("pref")).toHaveTextContent("light");
    expect(document.documentElement).toHaveClass("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });
});

// Chrome blocking site data, or third-party cookies inside an embed's iframe,
// makes reading `localStorage` throw; the page must still render (w5/1297).
describe("ThemeProvider with storage blocked", () => {
  let restoreStorage: () => void;

  beforeEach(() => {
    document.documentElement.classList.remove("light", "dark");
    delete window.__THEME__;
    restoreStorage = blockLocalStorage();
  });

  afterEach(() => {
    restoreStorage();
    window.history.replaceState(window.history.state, "", "/");
    document.documentElement.classList.remove("light", "dark");
  });

  async function renderProvider() {
    render(
      <ThemeProvider defaultTheme="system">
        <Probe />
      </ThemeProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
  }

  it("paints the system theme before the provider mounts", async () => {
    installMatchMedia(true);
    new Function(themeScript)();
    const firstPaint = document.documentElement.className;
    const stopRecording = recordRootClasses();
    await renderProvider();
    const changes = stopRecording();

    expect(firstPaint).toBe("dark");
    expect(changes).toEqual([]);
    expect(screen.getByTestId("pref")).toHaveTextContent("system");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("renders with ?theme=dark", async () => {
    installMatchMedia(false);
    window.history.replaceState(window.history.state, "", "/?theme=dark");
    await renderProvider();

    expect(screen.getByTestId("pref")).toHaveTextContent("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("still changes the theme when one is chosen", async () => {
    installMatchMedia(false);
    await renderProvider();
    expect(document.documentElement.classList.contains("light")).toBe(true);

    await act(async () => {
      screen.getByRole("button", { name: "pick-dark" }).click();
    });

    expect(screen.getByTestId("pref")).toHaveTextContent("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});
