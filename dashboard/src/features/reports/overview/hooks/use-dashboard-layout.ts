import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import {
  getCookie,
  setCookie,
} from "@/common/hooks/use-cookie-storage-state/cookie";

/**
 * The overview's modules. Income vs Expenses and Cash Flow now live inside
 * Money movement, and the Balance Sheet pies became the holdings shares in
 * Financial position; a saved layout that still names them loses those ids
 * (normalizeDashboardLayout keeps known ids only) and keeps the rest.
 */
export const DASHBOARD_WIDGET_IDS = [
  "financial-position",
  "money-movement",
  "recent-activity",
  "readme",
] as const;

export type DashboardWidgetId = (typeof DASHBOARD_WIDGET_IDS)[number];

export type DashboardLayout = {
  version: 1;
  order: DashboardWidgetId[];
  hidden: DashboardWidgetId[];
};

export const DEFAULT_DASHBOARD_LAYOUT: DashboardLayout = {
  version: 1,
  order: [...DASHBOARD_WIDGET_IDS],
  hidden: [],
};

const DASHBOARD_LAYOUT_EVENT = "dashboard-layout-change";
const COOKIE_OPTIONS = { expires: 365, path: "/", sameSite: "lax" } as const;

function readLocalLayout(storageKey: string): string {
  try {
    return window.localStorage.getItem(storageKey) ?? "";
  } catch {
    return "";
  }
}

function readLayoutCookie(cookieKey: string): string {
  try {
    return getCookie(cookieKey) ?? "";
  } catch {
    return "";
  }
}

function writeLayoutCookie(cookieKey: string, value: string): boolean {
  try {
    setCookie(cookieKey, value, COOKIE_OPTIONS);
    // Browsers can refuse cookie writes without throwing.
    return readLayoutCookie(cookieKey) === value;
  } catch {
    return false;
  }
}

function parseStoredLayout(
  raw: string,
  defaultLayout: DashboardLayout,
): DashboardLayout {
  if (!raw) return defaultLayout;
  try {
    return normalizeDashboardLayout(JSON.parse(raw), defaultLayout);
  } catch {
    return defaultLayout;
  }
}

export function normalizeDashboardLayout(
  value: unknown,
  defaultLayout = DEFAULT_DASHBOARD_LAYOUT,
): DashboardLayout {
  if (!value || typeof value !== "object") return defaultLayout;
  const candidate = value as Partial<DashboardLayout>;
  const known = new Set<DashboardWidgetId>(DASHBOARD_WIDGET_IDS);
  const suppliedOrder = Array.isArray(candidate.order)
    ? candidate.order.filter(
        (id): id is DashboardWidgetId =>
          typeof id === "string" && known.has(id as DashboardWidgetId),
      )
    : [];
  const deduplicatedOrder = Array.from(new Set(suppliedOrder));
  const missing = defaultLayout.order.filter(
    (id) => !deduplicatedOrder.includes(id),
  );
  const hidden = Array.isArray(candidate.hidden)
    ? Array.from(
        new Set(
          candidate.hidden.filter(
            (id): id is DashboardWidgetId =>
              typeof id === "string" && known.has(id as DashboardWidgetId),
          ),
        ),
      )
    : [];

  return {
    version: 1,
    order: [...deduplicatedOrder, ...missing],
    hidden,
  };
}

export function useDashboardLayout(ledgerId: string) {
  const defaultLayout = DEFAULT_DASHBOARD_LAYOUT;
  const storageKey = `ledger.${ledgerId}.overview.layout.v1`;
  const cookieKey = `beancount.overviewLayout.${encodeURIComponent(ledgerId)}`;
  const localEventName = `${DASHBOARD_LAYOUT_EVENT}:${storageKey}`;
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const handleStorage = (event: StorageEvent) => {
        if (
          event.key === storageKey ||
          (event.key === localEventName && event.newValue !== null)
        ) {
          onStoreChange();
        }
      };
      window.addEventListener("storage", handleStorage);
      window.addEventListener(localEventName, onStoreChange);
      return () => {
        window.removeEventListener("storage", handleStorage);
        window.removeEventListener(localEventName, onStoreChange);
      };
    },
    [localEventName, storageKey],
  );
  const getServerSnapshot = useCallback(
    () => readLayoutCookie(cookieKey),
    [cookieKey],
  );
  const getSnapshot = useCallback(
    () => getServerSnapshot() || readLocalLayout(storageKey),
    [getServerSnapshot, storageKey],
  );
  const rawLayout = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );
  const layout = useMemo(
    () => parseStoredLayout(rawLayout, defaultLayout),
    [rawLayout, defaultLayout],
  );

  const saveLayout = useCallback(
    (next: DashboardLayout) => {
      const raw = JSON.stringify(next);
      const inCookie = writeLayoutCookie(cookieKey, raw);
      try {
        if (inCookie) {
          window.localStorage.removeItem(storageKey);
          // Cookies do not emit a storage event. Notify other tabs while
          // keeping the layout itself in only one place.
          window.localStorage.setItem(localEventName, "1");
          window.localStorage.removeItem(localEventName);
        } else {
          window.localStorage.setItem(storageKey, raw);
        }
      } catch {
        if (!inCookie) return;
      }
      window.dispatchEvent(new Event(localEventName));
    },
    [cookieKey, localEventName, storageKey],
  );

  useEffect(() => {
    if (getServerSnapshot()) return;
    const legacy = readLocalLayout(storageKey);
    if (legacy) saveLayout(parseStoredLayout(legacy, defaultLayout));
  }, [defaultLayout, getServerSnapshot, saveLayout, storageKey]);

  const updateLayout = useCallback(
    (update: (current: DashboardLayout) => DashboardLayout) => {
      const current = parseStoredLayout(getSnapshot(), defaultLayout);
      const next = update(current);
      if (next !== current) saveLayout(next);
    },
    [defaultLayout, getSnapshot, saveLayout],
  );

  const setVisible = useCallback(
    (id: DashboardWidgetId, visible: boolean) => {
      updateLayout((current) => ({
        ...current,
        hidden: visible
          ? current.hidden.filter((hiddenId) => hiddenId !== id)
          : Array.from(new Set([...current.hidden, id])),
      }));
    },
    [updateLayout],
  );

  const move = useCallback(
    (
      id: DashboardWidgetId,
      direction: -1 | 1,
      unavailable?: DashboardWidgetId,
    ) => {
      updateLayout((current) => {
        const index = current.order.indexOf(id);
        const adjacent = index + direction;
        const target =
          unavailable && current.order[adjacent] === unavailable
            ? adjacent + direction
            : adjacent;
        if (
          index < 0 ||
          id === unavailable ||
          target < 0 ||
          target >= current.order.length
        ) {
          return current;
        }
        const order = [...current.order];
        [order[index], order[target]] = [order[target], order[index]];
        return { ...current, order };
      });
    },
    [updateLayout],
  );

  const reset = useCallback(() => {
    updateLayout(() => defaultLayout);
  }, [updateLayout, defaultLayout]);

  return {
    layout,
    setVisible,
    move,
    reset,
  };
}
