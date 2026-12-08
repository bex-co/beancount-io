import { useState, useCallback, useEffect, useRef } from "react";

/**
 * Options for useWebStorageState hook
 */
export interface UseWebStorageStateOptions<T> {
  /**
   * Serializer function to convert value to string
   * @default JSON.stringify
   */
  serializer?: (value: T) => string;

  /**
   * Deserializer function to convert string to value
   * @default JSON.parse
   */
  deserializer?: (value: string) => T;

  /**
   * Whether to sync state across tabs/windows. Only meaningful for a storage
   * shared across tabs: after a write the hook dispatches `syncEventName` so
   * the same tab follows, and listens for it alongside the native `storage`
   * event from other tabs.
   * @default false
   */
  syncAcrossTabs?: boolean;

  /**
   * Custom-event name for same-tab sync. Read only when `syncAcrossTabs` is
   * true, so backends without sync (sessionStorage) leave it unset.
   */
  syncEventName?: string;
}

type WebStorageArea = "localStorage" | "sessionStorage";

/**
 * State synced with a synchronous Web Storage area (`localStorage`,
 * `sessionStorage`). The two public hooks are thin wrappers pinning their
 * backend: this core owns the lazy read, the stale-closure-safe write, the
 * removal and the optional cross-tab sync, so a fix to any of them lands in
 * both places at once.
 *
 * The area is resolved lazily via `globalThis[area]` inside each try/catch so
 * SSR (no Web Storage) and blocked-storage browsers (`SecurityError` on getter
 * access) fall back to `defaultValue` instead of throwing during render.
 *
 * @param area - the Web Storage area to read and write ("localStorage" or "sessionStorage")
 * @param key - storage key
 * @param defaultValue - default value if key doesn't exist
 * @param options - configuration options
 * @returns [value, setValue, removeValue] - stateful value and setter
 */
export function useWebStorageState<T>(
  area: WebStorageArea,
  key: string,
  defaultValue: T,
  options: UseWebStorageStateOptions<T> = {},
): [T, (value: T | ((prev: T) => T)) => void, () => void] {
  const {
    serializer = JSON.stringify,
    deserializer = JSON.parse,
    syncAcrossTabs = false,
    syncEventName,
  } = options;

  /**
   * Read value from storage with error handling
   */
  const readValue = (): T => {
    try {
      const item = globalThis[area].getItem(key);
      if (item === null) {
        return defaultValue;
      }
      return deserializer(item) as T;
    } catch (error) {
      console.warn(`Failed to read ${area} key "${key}":`, error);
      return defaultValue;
    }
  };

  // Initialize state with lazy initialization
  const [storedValue, setStoredValue] = useState<T>(readValue);

  // Keep a ref to always access the latest storedValue without stale closure.
  // Updated via useEffect (after render) to satisfy react-hooks/refs rules.
  const storedValueRef = useRef(storedValue);
  useEffect(() => {
    storedValueRef.current = storedValue;
  }, [storedValue]);

  /**
   * Write value to storage with error handling
   */
  const setValue = useCallback(
    (value: T | ((prev: T) => T)) => {
      try {
        // Read latest value from ref to avoid stale closure
        const valueToStore =
          value instanceof Function ? value(storedValueRef.current) : value;

        // Update state
        setStoredValue(valueToStore);

        // Persist to storage
        globalThis[area].setItem(key, serializer(valueToStore));

        // Dispatch custom event for cross-tab sync
        if (syncAcrossTabs && syncEventName) {
          window.dispatchEvent(
            new CustomEvent(syncEventName, {
              detail: { key, value: valueToStore },
            }),
          );
        }
      } catch (error) {
        console.warn(`Failed to write ${area} key "${key}":`, error);
      }
    },
    [area, key, serializer, syncAcrossTabs, syncEventName],
  );

  /**
   * Remove value from storage
   */
  const removeValue = useCallback(() => {
    try {
      globalThis[area].removeItem(key);
      setStoredValue(defaultValue);

      // Dispatch custom event for cross-tab sync
      if (syncAcrossTabs && syncEventName) {
        window.dispatchEvent(
          new CustomEvent(syncEventName, {
            detail: { key, value: null },
          }),
        );
      }
    } catch (error) {
      console.warn(`Failed to remove ${area} key "${key}":`, error);
    }
  }, [area, key, defaultValue, syncAcrossTabs, syncEventName]);

  /**
   * Listen for storage events (cross-tab sync)
   */
  useEffect(() => {
    if (!syncAcrossTabs || !syncEventName) return;

    const handleStorageChange = (e: StorageEvent | CustomEvent) => {
      // Handle native storage event (other tabs)
      if (e instanceof StorageEvent) {
        if (e.key === key && e.newValue !== null) {
          try {
            setStoredValue(deserializer(e.newValue));
          } catch (error) {
            console.warn(
              `Failed to deserialize storage event for key "${key}":`,
              error,
            );
          }
        } else if (e.key === key && e.newValue === null) {
          setStoredValue(defaultValue);
        }
      }
      // Handle custom event (same tab)
      else if ("detail" in e) {
        const detail = e.detail as { key: string; value: T | null };
        if (detail.key === key) {
          setStoredValue(detail.value ?? defaultValue);
        }
      }
    };

    // Listen for both native storage events and custom events
    window.addEventListener("storage", handleStorageChange as EventListener);
    window.addEventListener(
      syncEventName,
      handleStorageChange as EventListener,
    );

    return () => {
      window.removeEventListener(
        "storage",
        handleStorageChange as EventListener,
      );
      window.removeEventListener(
        syncEventName,
        handleStorageChange as EventListener,
      );
    };
  }, [key, defaultValue, deserializer, syncAcrossTabs, syncEventName]);

  return [storedValue, setValue, removeValue];
}
