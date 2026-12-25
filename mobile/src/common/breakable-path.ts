/** A run of the marks people part a file name with, before more of the name. */
const NAME_JOINT = /[-_/]+(?=[^-_/])/g;

/**
 * A file name or path with a zero-width space after each "-", "_" and "/", for
 * a Text that wraps it whole. iOS breaks no line between a hyphen and a digit,
 * nor at an underscore, so at AX2 `chase-checking-statement-2026-11.beancount`
 * wrapped inside its month ("statement-2026-1" / "1.beancount"); this wraps it
 * as "statement-2026-" / "11.beancount" (w23-routine/522). For drawing only:
 * whatever holds the Text names the file in a label of its own, without the
 * breaks, as `accountLine` does for an account (w23-routine/414).
 */
export function breakablePath(path: string): string {
  return path.replace(NAME_JOINT, "$&\u200B");
}
