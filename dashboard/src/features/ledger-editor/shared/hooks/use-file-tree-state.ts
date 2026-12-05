import { useCallback, useSyncExternalStore } from "react";

/**
 * Which folders the reader has opened in a ledger's file tree. The folder and
 * file pages are separate routes, so the tree remounts between them; keeping
 * the open folders here, per ledger and per tab, means moving between a folder
 * and a file never closes what the reader opened. Nothing is persisted: a
 * reload starts again from the current file's folders.
 */
const openFolders = new Map<string, ReadonlySet<string>>();
const listeners = new Set<() => void>();
const EMPTY: ReadonlySet<string> = new Set();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function update(ledgerId: string, next: ReadonlySet<string>) {
  openFolders.set(ledgerId.toLowerCase(), next);
  for (const listener of listeners) listener();
}

/** The folders that contain `path`, outermost first ("a/b/c" → a, a/b). */
export function ancestorFolders(path: string): string[] {
  const segments = path.split("/").filter(Boolean);
  return segments
    .slice(0, -1)
    .map((_, index) => segments.slice(0, index + 1).join("/"));
}

export function useFileTreeState(ledgerId: string) {
  const key = ledgerId.toLowerCase();
  const open = useSyncExternalStore(
    subscribe,
    () => openFolders.get(key) ?? EMPTY,
    () => EMPTY,
  );

  const setOpen = useCallback(
    (folder: string, isOpen: boolean) => {
      const current = openFolders.get(key) ?? EMPTY;
      if (current.has(folder) === isOpen) return;
      const next = new Set(current);
      if (isOpen) next.add(folder);
      else next.delete(folder);
      update(key, next);
    },
    [key],
  );

  /** Open every folder on the way to `path`, keeping the others as they are. */
  const reveal = useCallback(
    (folders: string[]) => {
      const current = openFolders.get(key) ?? EMPTY;
      if (folders.every((folder) => current.has(folder))) return;
      update(key, new Set([...current, ...folders]));
    },
    [key],
  );

  return { open, setOpen, reveal };
}
