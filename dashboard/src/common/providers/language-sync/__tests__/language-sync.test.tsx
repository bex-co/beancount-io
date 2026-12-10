import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  RouterProvider,
  createBrowserHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { LanguageSync } from "../index";
import { useChangeLanguage } from "@/common/hooks/use-change-language";
import { useTranslation } from "react-i18next";
import { buildUrlWithLanguage } from "@/i18n/sync-language-search-param";
import { blockLocalStorage } from "@/test/blocked-storage";

vi.unmock("react-i18next");
vi.unmock("@/i18n");
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

let browserHistory: ReturnType<typeof createBrowserHistory> | undefined;
afterEach(() => {
  cleanup();
  browserHistory?.destroy();
  browserHistory = undefined;
});

function Probe() {
  const { i18n } = useTranslation();
  const { changeLanguage } = useChangeLanguage();
  return (
    <div>
      <div data-testid="lang">{i18n.language}</div>
      <button type="button" onClick={() => void changeLanguage("en")}>
        pick-en
      </button>
      <LanguageSync />
    </div>
  );
}

async function mountLanguageHarness(initialEntry: string) {
  const localization = createLocalization();
  if (initialEntry.includes("lang=zh")) {
    await localization.changeLanguage("zh");
  }

  window.history.replaceState(null, "", initialEntry);
  browserHistory = createBrowserHistory();

  const rootRoute = createRootRoute({
    component: () => (
      <LocalizationProvider localization={localization}>
        <Probe />
      </LocalizationProvider>
    ),
  });

  const router = createRouter({
    routeTree: rootRoute,
    history: browserHistory,
  });

  await router.load();
  render(<RouterProvider router={router} />);

  await waitFor(() => {
    expect(screen.getByTestId("lang")).toBeInTheDocument();
  });

  return { router, localization };
}

describe("buildUrlWithLanguage", () => {
  it("sets lang while preserving other params and returns null when unchanged", () => {
    expect(buildUrlWithLanguage("/report?time=2016&lang=zh", "en")).toBe(
      "/report?time=2016&lang=en",
    );
    expect(buildUrlWithLanguage("/report?time=2016&lang=en", "en")).toBeNull();
  });
});

describe("LanguageSync with URL lang", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("lets an explicit English choice win over an existing ?lang=zh", async () => {
    const { router, localization } = await mountLanguageHarness(
      "/settings/general?lang=zh",
    );

    expect(screen.getByTestId("lang")).toHaveTextContent("zh");
    expect(router.state.location.searchStr).toContain("lang=zh");

    await act(async () => {
      screen.getByRole("button", { name: "pick-en" }).click();
    });

    await waitFor(() => {
      expect(screen.getByTestId("lang")).toHaveTextContent("en");
    });
    expect(localization.i18n.language).toBe("en");
    expect(localStorage.setItem).toHaveBeenCalledWith("i18nextLng", "en");
    expect(window.location.search).toMatch(/[?&]lang=en(?:&|$)/);

    await act(async () => {
      await Promise.resolve();
    });
    expect(localization.i18n.language).toBe("en");
    expect(window.location.search).toMatch(/[?&]lang=en(?:&|$)/);
  });

  it("applies pushed language links but preserves the chosen language when traversing history", async () => {
    const { router } = await mountLanguageHarness("/settings/general?lang=de");
    await waitFor(() => {
      expect(screen.getByTestId("lang")).toHaveTextContent("de");
    });

    const localizedEntry = "/settings/general?time=2016&lang=zh#summary";
    await act(async () => router.history.push(localizedEntry));
    await waitFor(() => {
      expect(screen.getByTestId("lang")).toHaveTextContent("zh");
      expect(document.cookie).toMatch(/(?:^|; )i18nextLng=zh(?:;|$)/);
    });
    const localizedState = window.history.state;

    await act(async () => router.history.push("/settings/general?time=2016"));
    await act(async () => {
      screen.getByRole("button", { name: "pick-en" }).click();
    });
    await waitFor(() => {
      expect(screen.getByTestId("lang")).toHaveTextContent("en");
      expect(document.cookie).toMatch(/(?:^|; )i18nextLng=en(?:;|$)/);
    });
    vi.mocked(localStorage.setItem).mockClear();
    const historyLength = window.history.length;

    router.history.back();
    await waitFor(() => {
      expect(window.location.hash).toBe("#summary");
      expect(window.location.search).toBe("?time=2016&lang=en");
      expect(router.state.location.searchStr).toBe("?time=2016&lang=en");
      expect(screen.getByTestId("lang")).toHaveTextContent("en");
    });
    expect(window.history.state).toEqual(localizedState);

    router.history.forward();
    await waitFor(() => expect(window.location.hash).toBe(""));
    expect(screen.getByTestId("lang")).toHaveTextContent("en");

    router.history.go(-2);
    await waitFor(() => {
      expect(window.location.search).toBe("?lang=en");
      expect(router.state.location.searchStr).toBe("?lang=en");
    });
    expect(screen.getByTestId("lang")).toHaveTextContent("en");
    expect(document.cookie).toMatch(/(?:^|; )i18nextLng=en(?:;|$)/);
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(window.history.length).toBe(historyLength);
  });

  it("keeps the saved language when history loads an earlier document", async () => {
    const previous = Object.getOwnPropertyDescriptor(
      window.performance,
      "getEntriesByType",
    );
    Object.defineProperty(window.performance, "getEntriesByType", {
      configurable: true,
      value: () => [{ type: "back_forward" }],
    });
    document.cookie = "i18nextLng=de; path=/";
    vi.mocked(localStorage.setItem).mockClear();

    try {
      const { router } = await mountLanguageHarness(
        "/settings/general?time=2016&lang=zh#summary",
      );

      await waitFor(() => {
        expect(screen.getByTestId("lang")).toHaveTextContent("de");
        expect(window.location.search).toBe("?time=2016&lang=de");
        expect(router.state.location.searchStr).toBe("?time=2016&lang=de");
      });
      expect(window.location.hash).toBe("#summary");
      expect(document.cookie).toMatch(/(?:^|; )i18nextLng=de(?:;|$)/);
      expect(localStorage.setItem).not.toHaveBeenCalled();
    } finally {
      if (previous) {
        Object.defineProperty(window.performance, "getEntriesByType", previous);
      } else {
        Reflect.deleteProperty(window.performance, "getEntriesByType");
      }
      document.cookie = "i18nextLng=; path=/; max-age=0";
    }
  });

  it("restores the saved language when a previously rendered document returns", async () => {
    await mountLanguageHarness("/settings/general?lang=zh");
    expect(screen.getByTestId("lang")).toHaveTextContent("zh");
    document.cookie = "i18nextLng=de; path=/";
    vi.mocked(localStorage.setItem).mockClear();

    try {
      await act(async () => {
        window.dispatchEvent(
          new PageTransitionEvent("pageshow", { persisted: true }),
        );
      });

      await waitFor(() => {
        expect(screen.getByTestId("lang")).toHaveTextContent("de");
        expect(window.location.search).toBe("?lang=de");
      });
      expect(document.cookie).toMatch(/(?:^|; )i18nextLng=de(?:;|$)/);
      expect(localStorage.setItem).not.toHaveBeenCalled();
    } finally {
      document.cookie = "i18nextLng=; path=/; max-age=0";
    }
  });
});

// Chrome blocking site data, or third-party cookies inside an embed's iframe,
// makes reading `localStorage` throw; the page must still render and switch
// language, remembering it only in the cookie (w5/1297).
describe("LanguageSync with storage blocked", () => {
  let restoreStorage: () => void;

  beforeEach(() => {
    vi.mocked(toast.error).mockClear();
    document.cookie = "i18nextLng=; path=/; max-age=0";
    restoreStorage = blockLocalStorage();
  });

  afterEach(() => {
    restoreStorage();
    document.cookie = "i18nextLng=; path=/; max-age=0";
  });

  it("renders ?lang=zh in Chinese and switches to English", async () => {
    const { router, localization } = await mountLanguageHarness(
      "/settings/general?lang=zh",
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId("lang")).toHaveTextContent("zh");
    expect(router.state.location.searchStr).toContain("lang=zh");

    await act(async () => {
      screen.getByRole("button", { name: "pick-en" }).click();
    });

    await waitFor(() => {
      expect(screen.getByTestId("lang")).toHaveTextContent("en");
    });
    expect(localization.i18n.language).toBe("en");
    expect(window.location.search).toMatch(/[?&]lang=en(?:&|$)/);
    expect(document.cookie).toMatch(/(?:^|; )i18nextLng=en(?:;|$)/);
    expect(toast.error).not.toHaveBeenCalled();
  });
});
