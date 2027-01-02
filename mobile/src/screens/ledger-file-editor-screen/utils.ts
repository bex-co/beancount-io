import type { ColorTheme } from "@/types/theme-props";
import { isolatePath } from "../../common/bidi";
import { sameLedgerFile } from "../../common/ledger-file-path";

type FileError = {
  message: string;
  lineno?: number | null;
  filename?: string | null;
  hint?: string | null;
};

/**
 * Whether a message names this file. A path in the message must be this
 * file's whole path, so `2023/x.bean` is not `2024/x.bean` (w21/089). The
 * engine always writes the full repository path, so a bare filename names a
 * root-level file and nothing in a folder: `parse errors in main.bean` is not
 * `sub/main.bean`'s (w21/310).
 */
function messageNamesFile(message: string, filePath: string): boolean {
  const fileName = filePath.split("/").pop() ?? filePath;
  let from = message.indexOf(fileName);
  while (from >= 0) {
    const start = message.slice(0, from).search(/\S*$/);
    const end = from + fileName.length;
    // A quoted name keeps its quote: `parsed: "sub.beancount"` never matched
    // (w21/773).
    const named = message
      .slice(start, end)
      .replace(/^["'\u201c\u2018«([]+/u, "");
    // The name must end there: `main.bean` is not the start of `main.beancount`
    // or `main.bean.bak` (w21/447). A sentence's own full stop does not count.
    const continues = /^(?:[\w-]|\.[\w-])/.test(message.slice(end));
    if (
      !continues &&
      ((named === fileName && fileName === filePath) ||
        sameLedgerFile(named, filePath))
    )
      return true;
    from = message.indexOf(fileName, from + 1);
  }
  return false;
}

export function filterFileErrors<T extends FileError>(
  allErrors: T[],
  filePath: string,
): T[] {
  return allErrors.filter((e) => {
    if (e.filename != null && e.filename !== "") {
      return sameLedgerFile(e.filename, filePath);
    }
    // `getLedgerErrors` can return a null filename and name the file in the
    // message instead ("parse errors in main.bean"). Verified against a live
    // ledger: without this fallback the banner matched nothing and never
    // rendered for any file, however broken the ledger was.
    return (
      typeof e.message === "string" && messageNamesFile(e.message, filePath)
    );
  });
}

/**
 * The rows the editor's error banner shows for this file: message, line and the
 * engine's fix hint. The hint was dropped here, so the banner never showed what
 * Notifications showed for the same error (w21/521).
 */
export function fileBannerErrors(
  allErrors: FileError[],
  filePath: string,
): {
  message: string;
  lineno: number | null | undefined;
  hint?: string | null;
}[] {
  return filterFileErrors(allErrors, filePath).map((e) => ({
    message: e.message,
    lineno: e.lineno,
    hint: e.hint,
  }));
}

/**
 * The most cells of a root file's name the header is sure to show whole. At
 * `large` the 14 pt monospaced title held about 24 beside Save on a 390 pt
 * iPhone; a narrower screen or a larger Save holds fewer (w23-routine/428).
 */
const HEADER_TITLE_CELLS = 20;

/** Han, kana and Hangul letters take about two cells of the monospaced face. */
const WIDE_LETTER =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;

function titleCells(name: string): number {
  let cells = 0;
  for (const letter of name) cells += WIDE_LETTER.test(letter) ? 2 : 1;
  return cells;
}

/**
 * The line that says which file this is, or null where the header already
 * shows it whole. The header shows the file name only, so
 * `books/2025/jan.bean` and `books/2026/jan.bean` looked the same before
 * saving (w21/590). iOS cuts a long title at its end, so a root name longer
 * than the header holds gets the line too: `checking-statements-2025.bean`
 * and `checking-statements-2026.bean` both read `checking-statements-202…`
 * (w23-routine/428). Paths with right-to-left segments are isolated
 * segment-by-segment so CoreText keeps folder and filename order root-first
 * (w23-routine/307).
 */
export function editorPathLine(path: string): string | null {
  return path.includes("/") || titleCells(path) > HEADER_TITLE_CELLS
    ? isolatePath(path)
    : null;
}

/**
 * Colors for the read-only notice. It is an explanatory sentence, not a
 * disabled control, so it uses the secondary-text role (`black80`) rather than
 * the placeholder/disabled ramp: light `black60` on the `black10` inset band
 * measured 1.62:1, unreadable at 13pt. Its Try again, when the permission
 * read failed (w23-routine/363), is a link in the primary color.
 */
export function readOnlyNoticeColors(theme: ColorTheme): {
  background: string;
  foreground: string;
  action: string;
} {
  return {
    background: theme.black10,
    foreground: theme.black80,
    action: theme.primary,
  };
}
