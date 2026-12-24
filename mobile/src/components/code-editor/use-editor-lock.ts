import { type RefObject, useCallback, useRef, useState } from "react";
import { settleWithin } from "@/common/settle-within";
import type { EditorRecovery } from "./editor-recovery";

/**
 * How long Copy & Reload waits for the new version. iOS gives a request up
 * after a minute without an answer and Android never does, and the editor takes
 * no typing meanwhile.
 */
export const RELOAD_TIMEOUT_MS = 60_000;

/** A page answers in milliseconds; one that is restarting may not at all. */
const LOCK_ANSWER_MS = 2000;

/**
 * Keeps the editor from taking edits while Copy & Reload runs. The new version
 * replaces the editor's text, so what was typed after the copy was made was in
 * neither (w23-routine/490).
 *
 * `whileLocked` starts `run` once the page has said that it is locked, and with
 * what text: the recovery's `latest()` is then the whole of it, including keys
 * the last draft lacks. The editor is unlocked however `run` ends, so `run`
 * must end: bound its requests with `RELOAD_TIMEOUT_MS`.
 */
export function useEditorLock(
  recovery: RefObject<EditorRecovery>,
  documentEpoch: RefObject<number>,
): {
  /** For the editor's `locked`, and to say so on the screen. */
  locked: boolean;
  /** For the editor's `onLocked`. */
  onLocked: (text: string, epoch: number) => Promise<void>;
  whileLocked: (run: () => Promise<void>) => Promise<void>;
} {
  const [locked, setLocked] = useState(false);
  const answered = useRef<() => void>(() => undefined);
  const onLocked = useCallback(
    async (text: string, epoch: number) => {
      // A page that restarted has the file as first loaded until its draft is
      // put back, under a new epoch.
      if (epoch !== documentEpoch.current) return;
      recovery.current.draft(text);
      answered.current();
    },
    [documentEpoch, recovery],
  );
  const whileLocked = useCallback(async (run: () => Promise<void>) => {
    const answer = new Promise<void>((resolve) => {
      answered.current = resolve;
    });
    setLocked(true);
    try {
      await settleWithin(answer, LOCK_ANSWER_MS);
      await run();
    } finally {
      setLocked(false);
    }
  }, []);
  return { locked, onLocked, whileLocked };
}
