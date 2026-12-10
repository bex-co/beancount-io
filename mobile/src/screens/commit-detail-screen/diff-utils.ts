type DiffLineType = "added" | "removed" | "context";

export type DiffLine = {
  type: DiffLineType;
  content: string;
};

/**
 * A diff's lines without their terminators. A CRLF file's content lines end in
 * `\r`, which iOS lays out as a paragraph break (every row double-spaced), and
 * the newline that ends the diff left an empty last row (w21/272). An empty
 * diff is still one empty line.
 */
function diffLines(diff: string): string[] {
  const lines = diff.split(/\r?\n/u);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * Classify each line of a unified diff by where it sits, not by prefix alone.
 * Inside a hunk a `+`/`-` always marks content, even when the content starts
 * with `++`/`--` (deleting a `---` line emits `----`). The `--- a/file` and
 * `+++ b/file` headers only appear between `diff --git` and the first `@@`.
 */
export function parseDiff(diff: string): DiffLine[] {
  let inHunk = false;
  return diffLines(diff).map((line): DiffLine => {
    if (line.startsWith("diff --git")) {
      inHunk = false;
    } else if (line.startsWith("@@")) {
      inHunk = true;
    } else if (inHunk && line.startsWith("+")) {
      return { type: "added", content: line };
    } else if (inHunk && line.startsWith("-")) {
      return { type: "removed", content: line };
    }
    return { type: "context", content: line };
  });
}

type CommitFileStatus = "added" | "removed" | "modified" | "renamed";

export type CommitFileRow = {
  filename: string;
  additions: number;
  deletions: number;
  status: CommitFileStatus;
  /** The path before a rename; null otherwise. */
  previousFilename: string | null;
};

/** A path as git writes it in C-style quotes, from its opening `"`. */
const QUOTED_PATH = /^"(?:[^"\\]|\\.)*"/su;

/** Git's single-letter escapes in a quoted path (quote.c's `cq_lookup`). */
const C_ESCAPES: Record<string, number> = {
  a: 0x07,
  b: 0x08,
  t: 0x09,
  n: 0x0a,
  v: 0x0b,
  f: 0x0c,
  r: 0x0d,
  '"': 0x22,
  "\\": 0x5c,
};

/**
 * A path as it is named in the repository. Git writes a path in C-style
 * quotes when it holds `"`, `\` or a control character, even with
 * `core.quotePath=false`: `"qa-c\"x.bean"`, `"qa-\nx.bean"`,
 * `"qa-caf\303\251.bean"`. The escapes and the octal bytes together spell
 * UTF-8, read here through percent-encoding because Hermes has no `Buffer`;
 * bytes that do not spell UTF-8 leave the path as git wrote it
 * (w23-routine/321, after the backend's w31-routine/423).
 */
function unquoteGitPath(path: string): string {
  if (QUOTED_PATH.exec(path)?.[0] !== path) return path;
  const parts = path
    .slice(1, -1)
    .matchAll(/\\([0-7]{3})|\\([abtnvfr"\\])|([^\\]+|\\)/gu);
  try {
    return decodeURIComponent(
      [...parts]
        .map(([, octal, escaped, plain]) => {
          if (plain !== undefined) return encodeURIComponent(plain);
          const byte = octal ? parseInt(octal, 8) : C_ESCAPES[escaped];
          return `%${byte.toString(16).padStart(2, "0")}`;
        })
        .join(""),
    );
  } catch {
    return path;
  }
}

/**
 * The new path of a `diff --git a/<p> b/<p>` header. Git quotes each side on
 * its own, and an unquoted path never holds a `"`, so the first `"` opens a
 * quoted side (w23-routine/321).
 */
function headerPath(line: string): string {
  const sides = line.slice("diff --git ".length);
  const quote = sides.indexOf('"');
  if (quote !== -1) {
    const newSide =
      quote > 0
        ? sides.slice(quote)
        : sides.slice((QUOTED_PATH.exec(sides)?.[0].length ?? 0) + 1);
    return unquoteGitPath(newSide).replace(/^b\//u, "");
  }
  // The two halves agree unless the file was renamed, and then `rename to`
  // names the new path.
  const rest = sides.slice("a/".length);
  const half = (rest.length - 3) / 2;
  return Number.isInteger(half) ? rest.slice(0, half) : rest;
}

/**
 * What the commit did to each file, read from the diff's extended headers:
 * `new file mode`, `deleted file mode` and a rename's `rename from`/`rename
 * to`. They are there even for an empty file, whose diff has no hunk. Keyed
 * by the (new) path.
 */
function fileHeaders(
  diff: string,
): Map<string, Pick<CommitFileRow, "status" | "previousFilename">> {
  const headers = new Map<
    string,
    Pick<CommitFileRow, "status" | "previousFilename">
  >();
  let current: Pick<CommitFileRow, "status" | "previousFilename"> | null = null;
  let path = "";
  let inHunk = false;
  for (const line of diffLines(diff)) {
    if (line.startsWith("diff --git ")) {
      path = headerPath(line);
      current = { status: "modified", previousFilename: null };
      headers.set(path, current);
      inHunk = false;
    } else if (!current || inHunk) {
      continue;
    } else if (line.startsWith("@@")) {
      inHunk = true;
    } else if (line.startsWith("new file mode")) {
      current.status = "added";
    } else if (line.startsWith("deleted file mode")) {
      current.status = "removed";
    } else if (line.startsWith("rename from ")) {
      current.status = "renamed";
      current.previousFilename = unquoteGitPath(
        line.slice("rename from ".length),
      );
    } else if (line.startsWith("rename to ")) {
      headers.delete(path);
      path = unquoteGitPath(line.slice("rename to ".length));
      headers.set(path, current);
    }
  }
  return headers;
}

/**
 * The commit's FILES rows. The server lists a rename as the old path plus the
 * new one, each with no line counts, and gives no status, so a rename read as
 * two untouched files and a created empty file looked like a deleted one
 * (w21/132). The diff the screen already reads says what happened.
 */
export function commitFileRows(
  files: readonly { filename: string; additions: number; deletions: number }[],
  diff: string | null | undefined,
): CommitFileRow[] {
  const headers = fileHeaders(diff ?? "");
  const renamedFrom = new Set(
    [...headers.values()].flatMap((h) =>
      h.previousFilename ? [h.previousFilename] : [],
    ),
  );
  return files.flatMap((file) => {
    const header = headers.get(file.filename);
    if (!header && renamedFrom.has(file.filename)) return [];
    return [
      {
        ...file,
        status: header?.status ?? "modified",
        previousFilename: header?.previousFilename ?? null,
      },
    ];
  });
}

/**
 * Diff lines drawn at first, and added by each "show more". The diff sits in a
 * panel as tall as its content inside the screen's own scroll, so the list
 * could not virtualize: a commit adding 20,000 lines built 20,000 rows before
 * the screen answered a touch (w21/379). The rest waits behind a button.
 */
export const DIFF_PAGE_LINES = 500;

/** How many lines the next "show more" adds. */
export function nextDiffChunk(shown: number, total: number): number {
  return Math.max(0, Math.min(DIFF_PAGE_LINES, total - shown));
}

/** The symbol a lone carriage return draws as. */
const CARRIAGE_RETURN_SYMBOL = "\u240d";

/**
 * A diff line as its row draws it: a carriage return left inside the line
 * shown as ␍. iOS lays one out as a paragraph break, so a narration's
 * "Order 12\r34" split onto a second row with no +/- (w21/827); the
 * editor keeps it as a character too (w21/815).
 */
export function diffLineText(content: string): string {
  return content.replace(/\r/g, CARRIAGE_RETURN_SYMBOL);
}
