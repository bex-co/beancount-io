import { useWebStorageState } from "./use-web-storage-state";

/**
 * Options for useLocalStorageState hook
 */
export interface UseLocalStorageStateOptions<T> {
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
   * Whether to sync state across tabs/windows
   * @default false
   */
  syncAcrossTabs?: boolean;
}

/** Same-tab sync event for localStorage writes. */
const LOCAL_STORAGE_CHANGE_EVENT = "local-storage-change";

/**
 * A React hook that syncs state with localStorage
 *
 * Features:
 * - Persists state to localStorage automatically
 * - Lazy initialization from localStorage
 * - Optional cross-tab synchronization
 * - Graceful error handling for localStorage failures
 * - Type-safe with TypeScript generics
 * - Customizable serialization/deserialization
 *
 * The storage mechanics live in `useWebStorageState`, shared with
 * `useSessionStorageState`; this wrapper pins the backend and the sync event.
 *
 * @param key - localStorage key
 * @param defaultValue - default value if key doesn't exist
 * @param options - configuration options
 * @returns [value, setValue, removeValue] - stateful value and setter
 *
 * @example
 * ```tsx
 * // Simple boolean state
 * const [isDismissed, setIsDismissed] = useLocalStorageState('banner-dismissed', false);
 *
 * // Complex object state
 * const [user, setUser] = useLocalStorageState('user', { name: '', email: '' });
 *
 * // With custom serialization
 * const [date, setDate] = useLocalStorageState('last-visit', new Date(), {
 *   serializer: (d) => d.toISOString(),
 *   deserializer: (s) => new Date(s),
 * });
 *
 * // With cross-tab sync
 * const [theme, setTheme] = useLocalStorageState('theme', 'light', {
 *   syncAcrossTabs: true,
 * });
 * ```
 */
export function useLocalStorageState<T>(
  key: string,
  defaultValue: T,
  options: UseLocalStorageStateOptions<T> = {},
): [T, (value: T | ((prev: T) => T)) => void, () => void] {
  return useWebStorageState(localStorage, "localStorage", key, defaultValue, {
    ...options,
    syncEventName: LOCAL_STORAGE_CHANGE_EVENT,
  });
}
