import { useWebStorageState } from "./use-web-storage-state";

/**
 * Options for useSessionStorageState hook
 */
export interface UseSessionStorageStateOptions<T> {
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
}

/**
 * A React hook that syncs state with sessionStorage
 *
 * Features:
 * - Persists state to sessionStorage automatically (cleared on tab/window close)
 * - Lazy initialization from sessionStorage
 * - Graceful error handling for sessionStorage failures
 * - Type-safe with TypeScript generics
 * - Customizable serialization/deserialization
 *
 * The storage mechanics live in `useWebStorageState`, shared with
 * `useLocalStorageState`; this wrapper pins the backend. Session storage is
 * per-tab, so there is no cross-tab sync option.
 *
 * @param key - sessionStorage key
 * @param defaultValue - default value if key doesn't exist
 * @param options - configuration options
 * @returns [value, setValue, removeValue] - stateful value and setter
 *
 * @example
 * ```tsx
 * // Simple boolean state
 * const [isDismissed, setIsDismissed] = useSessionStorageState('banner-dismissed', false);
 *
 * // Complex object state
 * const [draft, setDraft] = useSessionStorageState('form-draft', { name: '', email: '' });
 *
 * // With custom serialization
 * const [date, setDate] = useSessionStorageState('selected-date', new Date(), {
 *   serializer: (d) => d.toISOString(),
 *   deserializer: (s) => new Date(s),
 * });
 * ```
 */
export function useSessionStorageState<T>(
  key: string,
  defaultValue: T,
  options: UseSessionStorageStateOptions<T> = {},
): [T, (value: T | ((prev: T) => T)) => void, () => void] {
  return useWebStorageState(
    sessionStorage,
    "sessionStorage",
    key,
    defaultValue,
    options,
  );
}
