import { vi } from "vitest";

/**
 * localStorage as a browser has it, holding `entries`; the shared mock in
 * `setup.ts` keeps nothing. Undo it with `vi.unstubAllGlobals()`.
 */
export function stubLocalStorage(entries: Record<string, string>) {
  const store = new Map(Object.entries(entries));
  vi.stubGlobal("localStorage", {
    get length() {
      return store.size;
    },
    key: (index: number) => [...store.keys()][index] ?? null,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
    clear: () => store.clear(),
  } satisfies Storage);
  return store;
}
