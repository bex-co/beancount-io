import { act, renderHook } from "@testing-library/react";
import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DASHBOARD_WIDGET_IDS,
  normalizeDashboardLayout,
  useDashboardLayout,
} from "../use-dashboard-layout";

const { getCookie, setCookie } = vi.hoisted(() => ({
  getCookie: vi.fn<(key: string) => string | undefined>(),
  setCookie: vi.fn<(key: string, value: string, options: unknown) => void>(),
}));

vi.mock("@/common/hooks/use-cookie-storage-state/cookie", () => ({
  getCookie,
  setCookie,
}));

const ledgerId = "owner/public";
const cookieKey = "beancount.overviewLayout.owner%2Fpublic";
const storageKey = "ledger.owner/public.overview.layout.v1";
const customLayout = normalizeDashboardLayout({
  order: ["recent-activity", "money-movement"],
  hidden: ["financial-position"],
});

function Modules() {
  const { layout } = useDashboardLayout(ledgerId);
  return createElement(
    "ol",
    null,
    layout.order
      .filter((id) => !layout.hidden.includes(id))
      .map((id) => createElement("li", { key: id }, id)),
  );
}

beforeEach(() => {
  const cookies = new Map<string, string>();
  getCookie.mockReset().mockImplementation((key) => cookies.get(key));
  setCookie.mockReset().mockImplementation((key, value) => {
    cookies.set(key, value);
  });
  const storage = new Map<string, string>();
  vi.mocked(window.localStorage.getItem).mockImplementation(
    (key) => storage.get(key) ?? null,
  );
  vi.mocked(window.localStorage.setItem).mockImplementation((key, value) => {
    storage.set(key, value);
  });
  vi.mocked(window.localStorage.removeItem).mockImplementation((key) => {
    storage.delete(key);
  });
  vi.mocked(window.localStorage.clear).mockImplementation(() => {
    storage.clear();
  });
});

describe("useDashboardLayout", () => {
  it("renders the saved order on the server and hydrates without changing it", async () => {
    setCookie(cookieKey, JSON.stringify(customLayout), {});
    const modules = createElement(Modules);
    const markup = renderToString(modules);
    expect(markup).toBe(
      "<ol><li>recent-activity</li><li>money-movement</li><li>readme</li></ol>",
    );

    const container = document.createElement("div");
    container.innerHTML = markup;
    const firstModule = container.querySelector("li");
    const onRecoverableError = vi.fn();
    const root = hydrateRoot(container, modules, { onRecoverableError });
    try {
      await act(async () => {});
      expect(container.innerHTML).toBe(markup);
      expect(container.querySelector("li")).toBe(firstModule);
      expect(onRecoverableError).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });

  it("serves the default layout when the reader has no cookie", () => {
    const markup = renderToString(createElement(Modules));
    expect(markup).toMatch(/^<ol><li>financial-position<\/li>/);
    const { result } = renderHook(() => useDashboardLayout(ledgerId));
    expect(result.current.layout.hidden).toEqual([]);
  });

  it("migrates the legacy value once, after the cookie can be read back", () => {
    window.localStorage.setItem(storageKey, JSON.stringify(customLayout));
    const { result, unmount } = renderHook(() => useDashboardLayout(ledgerId));
    expect(result.current.layout).toEqual(customLayout);
    expect(JSON.parse(getCookie(cookieKey) ?? "null")).toEqual(customLayout);
    expect(setCookie).toHaveBeenCalledWith(cookieKey, expect.any(String), {
      expires: 365,
      path: "/",
      sameSite: "lax",
    });
    expect(window.localStorage.getItem(storageKey)).toBeNull();
    unmount();

    expect(
      renderHook(() => useDashboardLayout(ledgerId)).result.current.layout,
    ).toEqual(customLayout);
    expect(setCookie).toHaveBeenCalledTimes(1);
  });

  it("preserves and updates the existing preference when cookies are refused", () => {
    setCookie.mockImplementation(() => {});
    window.localStorage.setItem(storageKey, JSON.stringify(customLayout));
    const { result } = renderHook(() => useDashboardLayout(ledgerId));
    expect(result.current.layout).toEqual(customLayout);
    expect(window.localStorage.getItem(storageKey)).not.toBeNull();
    act(() => result.current.setVisible("readme", false));
    expect(result.current.layout.hidden).toEqual([
      "financial-position",
      "readme",
    ]);
  });
});

describe("normalizeDashboardLayout", () => {
  it("defaults to reports before README without writing a preference", () => {
    const { result } = renderHook(() => useDashboardLayout("owner/public"));
    expect(result.current.layout.order[0]).toBe("financial-position");
    expect(result.current.layout.order.at(-1)).toBe("readme");
    expect(result.current.layout.hidden).toEqual([]);
    expect(
      window.localStorage.getItem("ledger.owner/public.overview.layout.v1"),
    ).toBeNull();
  });

  it("keeps a saved README-first order and visibility, and resets to data first", () => {
    const saved = {
      version: 1,
      order: [
        "readme",
        ...DASHBOARD_WIDGET_IDS.filter((id) => id !== "readme"),
      ],
      hidden: ["readme"],
    };
    window.localStorage.setItem(
      "ledger.owner/public.overview.layout.v1",
      JSON.stringify(saved),
    );
    const { result } = renderHook(() => useDashboardLayout("owner/public"));
    expect(result.current.layout).toEqual(saved);
    act(() => result.current.reset());
    expect(result.current.layout.order[0]).toBe("financial-position");
    expect(result.current.layout.order.at(-1)).toBe("readme");
    expect(result.current.layout.hidden).toEqual([]);
  });

  it("keeps public defaults usable when localStorage is denied", () => {
    vi.mocked(window.localStorage.getItem).mockImplementation(() => {
      throw new Error("Storage denied");
    });
    const { result } = renderHook(() => useDashboardLayout("owner/public"));
    expect(result.current.layout.order).toEqual(DASHBOARD_WIDGET_IDS);
  });

  it("repairs stale IDs, duplicates, and newly introduced widgets", () => {
    const result = normalizeDashboardLayout({
      version: 0,
      order: ["recent-activity", "removed-widget", "recent-activity"],
      hidden: ["readme", "removed-widget", "readme"],
    });

    expect(result.version).toBe(1);
    expect(result.order[0]).toBe("recent-activity");
    expect(result.order).toHaveLength(DASHBOARD_WIDGET_IDS.length);
    expect(new Set(result.order)).toEqual(new Set(DASHBOARD_WIDGET_IDS));
    expect(result.hidden).toEqual(["readme"]);
  });

  it("keeps a layout saved before the money and balance modules merged", () => {
    // Income vs Expenses and Cash Flow moved into Money movement, and the
    // Balance Sheet pies into the holdings shares: their ids drop out, and
    // the reader's own order and choices for the rest survive.
    const result = normalizeDashboardLayout({
      version: 1,
      order: [
        "recent-activity",
        "cash-flow",
        "money-movement",
        "income-expenses",
        "balance-sheet",
        "financial-position",
        "readme",
      ],
      hidden: ["cash-flow", "readme"],
    });

    expect(result.order).toEqual([
      "recent-activity",
      "money-movement",
      "financial-position",
      "readme",
    ]);
    expect(result.hidden).toEqual(["readme"]);
  });

  it("falls back to the complete default layout for invalid data", () => {
    const result = normalizeDashboardLayout(null);
    expect(result.order).toEqual(DASHBOARD_WIDGET_IDS);
    expect(result.hidden).toEqual([]);
  });

  it("persists visibility and order independently for each ledger", () => {
    const first = renderHook(() => useDashboardLayout("owner/first"));

    act(() => {
      first.result.current.setVisible("readme", false);
      first.result.current.move("recent-activity", -1);
    });

    expect(getCookie("beancount.overviewLayout.owner%2Ffirst")).toContain(
      "readme",
    );
    expect(first.result.current.layout.hidden).toContain("readme");
    expect(first.result.current.layout.order.indexOf("recent-activity")).toBe(
      1,
    );
    first.unmount();

    const restored = renderHook(() => useDashboardLayout("owner/first"));
    expect(restored.result.current.layout.hidden).toContain("readme");
    expect(
      restored.result.current.layout.order.indexOf("recent-activity"),
    ).toBe(1);

    const otherLedger = renderHook(() => useDashboardLayout("owner/second"));
    expect(otherLedger.result.current.layout.hidden).toEqual([]);
    expect(otherLedger.result.current.layout.order).toEqual(
      DASHBOARD_WIDGET_IDS,
    );
  });
});
