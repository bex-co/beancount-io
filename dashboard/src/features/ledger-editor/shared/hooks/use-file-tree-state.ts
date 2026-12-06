import { useCallback, useSyncExternalStore } from "react";

/**
 * Which folders the reader has opened in a ledger's file tree. The folder and
 * file pages are separate routes, so the tree remounts between them; keeping
 * the open folders here, per ledger and per tab, means moving between a folder
 * and a file never closes what the reader opened. Nothing is persisted: a
 * reload starts again from the current file's folders.
 *
 * `revealed` is the path whose folders were last opened for it, so arriving
 * at a file opens the way to it once, and the reader can close those folders
 * again afterwards.
 */
interface TreeState {
  open: ReadonlySet<string>;
  revealed: string | null;
}

const states = new Map<string, TreeState>();
const listeners = new Set<() => void>();
const EMPTY: TreeState = { open: new Set(), revealed: null };

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function update(key: string, next: TreeState) {
  states.set(key, next);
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
  const { open, revealed } = useSyncExternalStore(
    subscribe,
    () => states.get(key) ?? EMPTY,
    () => EMPTY,
  );

  const setOpen = useCallback(
    (folder: string, isOpen: boolean) => {
      const current = states.get(key) ?? EMPTY;
      if (current.open.has(folder) === isOpen) return;
      const next = new Set(current.open);
      if (isOpen) next.add(folder);
      else next.delete(folder);
      update(key, { ...current, open: next });
    },
    [key],
  );

  /**
   * Open every folder on the way to `path`, keeping the others as they are,
   * once per path: a folder the reader closes afterwards stays closed.
   */
  const reveal = useCallback(
    (path: string) => {
      const current = states.get(key) ?? EMPTY;
      if (current.revealed === path) return;
      update(key, {
        open: new Set([...current.open, ...ancestorFolders(path)]),
        revealed: path,
      });
    },
    [key],
  );

  return { open, revealed, setOpen, reveal };
}
