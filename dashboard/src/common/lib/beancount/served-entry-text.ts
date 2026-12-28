/**
 * An entry's source as the server hands it over, ready to show or edit. The
 * server cuts a file at `\n`, so in a CRLF file the entry's last line comes with
 * the `\r` of its line break and no `\n` after it. Monaco reads that `\r` as one
 * more line break: the entry opened with an empty line that is not in the file
 * (w23-routine/513). A save needs no `\r` back: the server ends the entry the
 * way the file does.
 */
export function servedEntryText(slice: string): string {
  return slice.replace(/\r$/, "");
}

/**
 * Whether two entry texts differ in their line breaks at most. Monaco gives an
 * edited text back with one kind of line break throughout, so a plain
 * comparison can call an edit undone by hand a change.
 */
export function isSameEntryText(a: string, b: string): boolean {
  const lines = (text: string) => text.replace(/\r\n?/g, "\n");
  return lines(a) === lines(b);
}

/**
 * Whether a carriage return stands inside a line, as in an imported narration.
 * Beancount keeps it as text; Monaco makes it a line break, and so does a save.
 */
export function hasLoneCarriageReturn(text: string): boolean {
  return /\r(?!\n)/.test(text);
}
