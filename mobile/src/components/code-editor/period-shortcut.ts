/**
 * Two spaces typed in a Beancount file stay two spaces (w23-routine/448).
 *
 * iOS's "." shortcut (Settings ▸ General ▸ Keyboard, on by default) turns a
 * space typed after a space into ". ", and the editor's `autocorrect="off"`
 * does not stop it. In the web view it arrives as one input that replaces the
 * space before the cursor with "." and then the second space on its own, so
 * `Assets:Cash  -10.05 USD`, typed with the two spaces Beancount's examples
 * put before an amount, read `Assets:Cash. -10.05 USD`: an account no ledger
 * accepts. CodeMirror already undoes the Mac and Android form, a "." inserted
 * before the cursor, but not this replacement.
 *
 * Import-free so the unit runner can load it (the @codemirror packages are
 * ESM-only); code-editor.tsx applies it to typed input in Beancount files.
 */

/** One change of an input: `[from, to)` of the old text replaced by `inserted`. */
export type InputChange = { from: number; to: number; inserted: string };

/**
 * The change to make instead when typed input is the shortcut's: a single
 * change replacing the space just before the cursor, after a non-space, with
 * "." or ". ". The period goes back to the space it replaced. Null for any
 * other input, a period typed on its own key included.
 *
 * @param text the old text between two positions
 * @param cursor the cursor before the input, null for a selection
 */
export function undoPeriodShortcut(
  text: (from: number, to: number) => string,
  cursor: number | null,
  changes: readonly InputChange[],
): InputChange | null {
  if (cursor === null || changes.length !== 1) return null;
  const [{ from, to, inserted }] = changes;
  if (to !== cursor || from !== to - 1 || text(from, to) !== " ") return null;
  if (inserted !== "." && inserted !== ". ") return null;
  if (from === 0 || /\s/u.test(text(from - 1, from))) return null;
  return { from, to, inserted: inserted.replace(".", " ") };
}
