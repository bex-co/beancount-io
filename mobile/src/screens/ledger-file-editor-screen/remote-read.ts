/**
 * What a fresh read of the open file does to the editor. A return to the app
 * re-reads every query on screen, this file and the ledger's errors with it,
 * and a return to this screen re-reads the file. The error banner shows the
 * newest errors, so the buffer has to describe the same revision: the banner
 * said "line 101" over a 100-line buffer, and its jump landed on the last line
 * (w23-routine/397).
 *
 * - `wait`: a save, an Overwrite or a Reload is running, and its own result
 *   decides. A read that found no file (deleted elsewhere) changes nothing.
 * - `current`: the server still has the revision the buffer is on.
 * - `swap`: the file moved on and nothing is unsaved, so its text comes in
 *   (w21/544), as on the dashboard, where a file without a draft shows the
 *   latest read.
 * - `hold`: the file moved on under unsaved edits. They stay, and so do the
 *   banner rows that went with them; Save then meets the changed-elsewhere
 *   prompt.
 */
export type RemoteReadOutcome = "wait" | "current" | "swap" | "hold";

export function remoteReadOutcome({
  remoteSha,
  bufferSha,
  unsaved,
  busy,
}: {
  remoteSha: string | null | undefined;
  bufferSha: string;
  unsaved: boolean;
  busy: boolean;
}): RemoteReadOutcome {
  if (busy || !remoteSha) return "wait";
  if (remoteSha === bufferSha) return "current";
  return unsaved ? "hold" : "swap";
}

/**
 * The banner rows that go with the buffer's own revision. They follow the
 * errors while nothing is unsaved and stay put while the user edits: a return
 * to the app re-reads the errors and the file in either order, and rows from
 * a newer file must not slip in before the file's read shows it moved on. The
 * first rows to arrive are taken even mid-edit.
 */
export function baseRowsAfter<T>(
  base: T | null,
  live: T,
  { loaded, unsaved }: { loaded: boolean; unsaved: boolean },
): T | null {
  return loaded && (!unsaved || base === null) ? live : base;
}

/**
 * The rows the banner holds in place of the live ones after a read: the base
 * rows once the file moves on under unsaved edits, until a read finds the
 * buffer current again or the text is swapped or saved.
 */
export function heldRowsAfter<T>(
  outcome: RemoteReadOutcome,
  held: T | null,
  base: T | null,
): T | null {
  if (outcome === "hold") return held ?? base;
  if (outcome === "wait") return held;
  return null;
}
