import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import type * as monaco from "monaco-editor";
import type { GetLedgerFileQuery } from "@/graphql/definitions";
import { useFilesWorkspace } from "./use-files-workspace";

type FileRevision = NonNullable<GetLedgerFileQuery["getLedgerFile"]>;

/** A file's edits, kept while the reader moves between files. */
export interface FileDraft {
  /** The editor's text. */
  content: string;
  /** The revision it was edited against; a save sends that revision's SHA. */
  base: FileRevision;
  /** Whether `content` differs from `base`. */
  dirty: boolean;
  /** A save of it is in flight. */
  saving?: boolean;
  /** A save was refused because another write changed the file first. */
  conflict?: boolean;
  /** A save was refused because the file was deleted elsewhere. */
  deleted?: boolean;
  /** Why the last save failed. Null means its outcome could not be verified. */
  failure?: string | null;
  /**
   * SHAs this tab's saves replaced. The file's own read may still return one
   * of them for a moment; it is older than `base`, not a newer revision.
   */
  superseded?: readonly string[];
}

type FileDraftUpdate =
  | FileDraft
  | null
  | ((current: FileDraft | undefined) => FileDraft | null);

function createDraftStore() {
  const drafts = new Map<string, FileDraft>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: (key: string) => drafts.get(key),
    set(key: string, update: FileDraftUpdate) {
      const current = drafts.get(key);
      const next = typeof update === "function" ? update(current) : update;
      if (next === (current ?? null)) return;
      if (next) drafts.set(key, next);
      else drafts.delete(key);
      notify();
    },
    /** Whether any path under `prefix` holds unsaved edits. */
    hasUnsaved(prefix: string) {
      for (const [key, draft] of drafts) {
        if (draft.dirty && key.startsWith(prefix)) return true;
      }
      return false;
    },
    /** The paths under `prefix` that hold unsaved edits. */
    unsaved: (prefix: string) =>
      [...drafts]
        .filter(([key, draft]) => draft.dirty && key.startsWith(prefix))
        .map(([key]) => key.slice(prefix.length))
        .sort(),
    clear(prefix: string) {
      const keys = [...drafts.keys()].filter((key) => key.startsWith(prefix));
      for (const key of keys) drafts.delete(key);
      if (keys.length > 0) notify();
    },
  };
}

/**
 * The Files workspace's drafts. They outlive the editor that holds one, so
 * opening another file and coming back keeps the text; leaving the workspace
 * asks first and then drops them (`FileDraftGuard`).
 */
const workspaceDrafts = createDraftStore();

/** Where each file was last scrolled and where its caret was. */
const viewStates = new Map<string, monaco.editor.ICodeEditorViewState>();

const keyOf = (ledgerId: string, path: string) =>
  `${ledgerId.toLowerCase()}\u0000${path}`;

/**
 * This file's draft, and how to change it. The setter keeps working after the
 * editor goes (a save that lands once another file is open). Outside a Files
 * workspace the draft lives as long as the component.
 */
export function useFileDraft(path: string) {
  const ledgerId = useFilesWorkspace()?.ledgerId;
  const [own] = useState(createDraftStore);
  const store = ledgerId ? workspaceDrafts : own;
  const key = keyOf(ledgerId ?? "", path);
  const draft = useSyncExternalStore(
    store.subscribe,
    () => store.get(key),
    () => undefined,
  );
  const setDraft = useCallback(
    (update: FileDraftUpdate) => store.set(key, update),
    [store, key],
  );
  return [draft, setDraft] as const;
}

/** Whether the workspace holds unsaved edits to this file. */
export function useHasFileDraft(ledgerId: string, path: string): boolean {
  const key = keyOf(ledgerId, path);
  return useSyncExternalStore(
    workspaceDrafts.subscribe,
    () => workspaceDrafts.get(key)?.dirty === true,
    () => false,
  );
}

/**
 * The revision the workspace's unsaved edit to this file was made against,
 * if there is one. It keeps its identity while the reader types.
 */
export function useDirtyDraftBase(
  ledgerId: string,
  path: string,
): FileRevision | undefined {
  const key = keyOf(ledgerId, path);
  return useSyncExternalStore(
    workspaceDrafts.subscribe,
    () => {
      const draft = workspaceDrafts.get(key);
      return draft?.dirty ? draft.base : undefined;
    },
    () => undefined,
  );
}

/** Whether the workspace holds unsaved edits to any of the ledger's files. */
export function useHasUnsavedFiles(ledgerId: string): boolean {
  const prefix = keyOf(ledgerId, "");
  return useSyncExternalStore(
    workspaceDrafts.subscribe,
    () => workspaceDrafts.hasUnsaved(prefix),
    () => false,
  );
}

/** The ledger's files with unsaved edits, in path order. */
export function useUnsavedFiles(ledgerId: string): string[] {
  // Paths cannot hold a NUL, so the joined list is a stable snapshot.
  const joined = useSyncExternalStore(
    workspaceDrafts.subscribe,
    () => unsavedFiles(ledgerId).join("\u0000"),
    () => "",
  );
  return useMemo(() => (joined ? joined.split("\u0000") : []), [joined]);
}

/** {@link useUnsavedFiles}, read at the moment it is asked. */
export function unsavedFiles(ledgerId: string): string[] {
  return workspaceDrafts.unsaved(keyOf(ledgerId, ""));
}

/** Drop one file's draft (it was deleted). */
export function discardFileDraft(ledgerId: string, path: string) {
  workspaceDrafts.set(keyOf(ledgerId, path), null);
}

/** Drop every draft of the ledger (the reader left without saving). */
export function discardFileDrafts(ledgerId: string) {
  workspaceDrafts.clear(keyOf(ledgerId, ""));
}

/**
 * The scroll and caret a file was left at, so returning to it continues
 * there. Outside a Files workspace nothing is remembered.
 */
export function useFileViewState(path: string) {
  const ledgerId = useFilesWorkspace()?.ledgerId;
  const key = ledgerId ? keyOf(ledgerId, path) : null;
  return useMemo(
    () => ({
      read: () => (key ? (viewStates.get(key) ?? null) : null),
      write: (state: monaco.editor.ICodeEditorViewState | null) => {
        if (key && state) viewStates.set(key, state);
      },
    }),
    [key],
  );
}
