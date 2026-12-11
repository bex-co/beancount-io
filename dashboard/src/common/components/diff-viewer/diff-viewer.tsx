import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import {
  computeNewLineNumber,
  computeOldLineNumber,
  Decoration,
  Diff,
  getChangeKey,
  Hunk,
  parseDiff,
  tokenize,
} from "react-diff-view";
import type {
  FileData,
  HunkData,
  HunkTokens,
  RenderToken,
  TokenNode,
} from "react-diff-view";
import { List, useListRef } from "react-window";
import {
  tokenizeBeancountDiff,
  isBeancountFile,
  shouldHighlightDiff,
} from "@/common/lib/diff/syntax-highlighter";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { useTranslations } from "@/common/hooks/use-translations";
import { getDiffFileId, parseDiffFileId } from "./diff-file-id";
import { hasRtlLetters, isolateRtlSource } from "@/common/lib/bidi/rtl-source";

// Virtualization thresholds
const VIRTUAL_SCROLL_THRESHOLD = 500; // Lines
const ROW_HEIGHT = 22; // Pixels per line
const HEADER_ROW_HEIGHT = 36;
const CONTAINER_HEIGHT = 600; // Max height in pixels
/** ~1s of frames waiting for the virtual list to become scrollable. */
const MAX_FOCUS_SCROLL_RETRIES = 60;

/** One-shot request to reveal a file once the parsed diff is ready. */
export interface DiffFileFocusRequest {
  fileId: string;
  token: number;
}

interface DiffViewerProps {
  diff: string;
  /** When set, scroll to this file once content can satisfy it. */
  focusRequest?: DiffFileFocusRequest | null;
  /** The "Changes" heading, focusable from script for a control it replaces. */
  headingRef?: Ref<HTMLHeadingElement>;
}

// Change type from HunkData
type ChangeType = HunkData["changes"][number];

type FlattenedRow =
  | { type: "file-header"; data: FileData }
  | { type: "file-note"; data: FileData }
  | { type: "missing-newline" }
  | { type: "hunk-header"; data: HunkData }
  | { type: "hunk-line"; data: ChangeType };

const HUNK_HEADER_CLASS = "border-b border-border bg-muted/60";
const LINE_NUMBER_CLASS =
  "diff-line-number mr-2 w-[6ch] shrink-0 text-right tabular-nums text-muted-foreground";

/**
 * Git ends a `---`/`+++` header with a TAB after a name containing
 * whitespace, and gitdiff-parser keeps that separator in the path, so the
 * file's section and its link disagreed (w4/263). A tab inside a real name
 * is always quoted and escaped, so a raw tab starts the separator.
 */
function withoutHeaderSeparator(path: string): string {
  const tab = path.indexOf("\t");
  return tab < 0 ? path : path.slice(0, tab);
}

/**
 * The path of a `diff --git a/<path> b/<path>` header whose two sides agree,
 * split at the midpoint because a path can hold a space or ` b/`. Null for a
 * rename, whose sides differ, and for a quoted header.
 */
function sameHeaderPath(header: string): string | null {
  const sides = header.slice("diff --git ".length);
  const half = (sides.length - 1) / 2;
  if (!Number.isInteger(half) || !sides.startsWith("a/")) return null;
  const path = sides.slice("a/".length, half);
  return sides.slice(half) === ` b/${path}` ? path : null;
}

/**
 * gitdiff-parser cuts an unquoted `diff --git` header at every space, and
 * only `---`/`+++` or `rename` lines put the paths right again. An added or
 * deleted binary, an empty file or a mode change has neither, so
 * `statement march 2026.pdf` read as a rename `statement → rch` (w5/1287).
 * The parser makes one file per header line, in order, so such a file takes
 * its path from its own header.
 */
function parseDiffFiles(diff: string): FileData[] {
  const files = parseDiff(diff, { nearbySequences: "zip" });
  const headers = diff
    .trim()
    .split("\n")
    .filter((line) => line.startsWith("diff --git"));
  return files.map((file, index) => {
    const path =
      file.hunks.length === 0 && headers.length === files.length
        ? sameHeaderPath(headers[index])
        : null;
    return path
      ? { ...file, oldPath: path, newPath: path }
      : {
          ...file,
          oldPath: withoutHeaderSeparator(file.oldPath),
          newPath: withoutHeaderSeparator(file.newPath),
        };
  });
}

function getDiffFilePath(file?: FileData): string {
  // Git uses /dev/null for the absent side of an added or deleted file.
  if (file?.newPath && file.newPath !== "/dev/null") return file.newPath;
  return file?.oldPath && file.oldPath !== "/dev/null" ? file.oldPath : "";
}

function isRenamed(file: FileData): boolean {
  return (
    Boolean(file.oldPath && file.newPath) &&
    file.oldPath !== "/dev/null" &&
    file.newPath !== "/dev/null" &&
    file.oldPath !== file.newPath
  );
}

/**
 * A rename names both sides, `old → new`; the section id stays on the new
 * path so links and rename-alias focus keep working (w2/109, w3-routine/482).
 */
function getDiffFileHeading(file: FileData): string {
  return isRenamed(file)
    ? `${file.oldPath} → ${file.newPath}`
    : getDiffFilePath(file);
}

function hunksHaveRtlLetters(hunks: HunkData[]): boolean {
  return hunks.some((hunk) =>
    hunk.changes.some((change) => hasRtlLetters(change.content)),
  );
}

/** The parser keeps Git's newline markers as flags for each side of the file. */
function missingNewlineChanges(file: FileData): ReadonlySet<ChangeType> {
  const marked = new Set<ChangeType>();
  if (file.oldEndingNewLine !== false && file.newEndingNewLine !== false) {
    return marked;
  }

  let lastOldLine: ChangeType | undefined;
  let lastNewLine: ChangeType | undefined;
  for (const hunk of file.hunks) {
    for (const change of hunk.changes) {
      if (change.type !== "insert") lastOldLine = change;
      if (change.type !== "delete") lastNewLine = change;
    }
  }
  if (file.oldEndingNewLine === false && lastOldLine) marked.add(lastOldLine);
  if (file.newEndingNewLine === false && lastNewLine) marked.add(lastNewLine);
  return marked;
}

/**
 * react-diff-view's own token rendering, with each text run's RTL words in
 * their own isolate: a Persian account segment otherwise drew the amount
 * inside the account path (w2/118). The line keeps w4/226's LTR isolate.
 */
function renderIsolatedNode(node: TokenNode, key: number): ReactNode {
  if (node.type === "text") {
    return (
      <Fragment key={key}>{isolateRtlSource(String(node.value))}</Fragment>
    );
  }
  // Highlighter tokens carry their classes as an array, as the default
  // renderer's `classnames` call accepts.
  const names: unknown = node.className ?? node.properties?.className;
  const className =
    node.type === "mark"
      ? `diff-code-mark diff-code-mark-${node.markType}`
      : node.type === "edit"
        ? "diff-code-edit"
        : Array.isArray(names)
          ? names.join(" ")
          : (names as string | undefined);
  return (
    <span key={key} className={className}>
      {node.value
        ? isolateRtlSource(String(node.value))
        : node.children?.map(renderIsolatedNode)}
    </span>
  );
}

const renderIsolatedToken: RenderToken = (token, _renderDefault, index) =>
  renderIsolatedNode(token, index);

export function DiffViewer({
  diff,
  focusRequest = null,
  headingRef,
}: DiffViewerProps) {
  const { t } = useTranslations();
  const heading = (
    <h2 ref={headingRef} tabIndex={-1} className="text-base font-semibold">
      {t("commits.changes")}
    </h2>
  );
  const addedLine = t("commits.addedLine");
  const removedLine = t("commits.removedLine");
  const missingNewlineLabel = (
    <span
      dir="auto"
      className="block px-3 font-sans text-xs leading-[22px] text-muted-foreground"
    >
      {t("commits.noNewlineAtEnd")}
    </span>
  );
  const renderLineMarker = (type: ChangeType["type"]) => {
    if (type === "normal") return null;
    const added = type === "insert";
    return (
      <span className="diff-line-marker">
        <span className="sr-only">{added ? addedLine : removedLine}</span>
        <span aria-hidden="true">{added ? "+" : "−"}</span>
      </span>
    );
  };
  const renderHunkHeader = (hunk: HunkData) => (
    <span
      className="block min-w-0 truncate px-2 py-1 text-xs text-muted-foreground"
      title={hunk.content}
    >
      <span className="sr-only" dir="auto">
        {t("commits.hunkStartsAt", {
          oldLine: hunk.oldStart,
          newLine: hunk.newStart,
        })}
      </span>
      <span aria-hidden="true" translate="no">
        {isolateRtlSource(hunk.content)}
      </span>
    </span>
  );
  const [firstVisibleRow, setFirstVisibleRow] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useListRef(null);
  const handledTokenRef = useRef<number | null>(null);
  // Bumped per animation frame while waiting for the virtual list's scroller
  // element, so the focus effect re-runs until the scroll can actually apply.
  const [listReadyTick, setListReadyTick] = useState(0);
  const retryTokenRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);

  // Parse the unified diff into file objects
  const files: FileData[] = useMemo(() => {
    if (!diff || diff.trim() === "") {
      return [];
    }

    try {
      return parseDiffFiles(diff);
    } catch (error) {
      console.error("Failed to parse diff:", error);
      return [];
    }
  }, [diff]);

  // Calculate total lines in diff
  const totalDiffLines = useMemo(() => {
    return files.reduce((sum, file) => {
      return (
        sum +
        file.hunks.reduce((hunkSum, hunk) => hunkSum + hunk.changes.length, 0)
      );
    }, 0);
  }, [files]);

  // Determine if we should apply syntax highlighting
  const shouldHighlight = shouldHighlightDiff(totalDiffLines);

  // Tokenize Beancount files for syntax highlighting (conditionally)
  const tokenizedFiles = useMemo(() => {
    return files.map((file) => {
      // Skip tokenization for large diffs
      if (!shouldHighlight) {
        return { file, tokens: null };
      }

      // Only apply syntax highlighting to .bean/.beancount files
      if (!isBeancountFile(getDiffFilePath(file))) {
        return { file, tokens: null };
      }

      try {
        const tokens = tokenizeBeancountDiff(file.hunks);
        return { file, tokens };
      } catch (error) {
        console.warn(`Failed to tokenize ${getDiffFilePath(file)}:`, error);
        return { file, tokens: null };
      }
    });
  }, [files, shouldHighlight]);

  // A file with RTL letters renders through tokens, plain ones when it has
  // no highlighting, so each line's RTL words can be isolated.
  const renderedFiles = useMemo(
    () =>
      tokenizedFiles.map(({ file, tokens }) => {
        if (!hunksHaveRtlLetters(file.hunks)) {
          return { file, tokens, renderToken: undefined };
        }
        let lineTokens: HunkTokens | null = tokens;
        if (!lineTokens) {
          try {
            lineTokens = tokenize(file.hunks);
          } catch {
            lineTokens = null;
          }
        }
        return {
          file,
          tokens: lineTokens,
          renderToken: lineTokens ? renderIsolatedToken : undefined,
        };
      }),
    [tokenizedFiles],
  );

  // Check if we should use virtual scrolling
  const shouldVirtualize = totalDiffLines > VIRTUAL_SCROLL_THRESHOLD;

  // Flatten hunks into array of rows for virtualization
  const flattenedRows = useMemo<FlattenedRow[]>(() => {
    if (!shouldVirtualize) return [];

    const rows: FlattenedRow[] = [];

    files.forEach((file) => {
      rows.push({ type: "file-header", data: file });
      if (file.hunks.length === 0) rows.push({ type: "file-note", data: file });
      const missingNewlines = missingNewlineChanges(file);

      file.hunks.forEach((hunk) => {
        rows.push({ type: "hunk-header", data: hunk });
        hunk.changes.forEach((change) => {
          rows.push({ type: "hunk-line", data: change });
          if (missingNewlines.has(change))
            rows.push({ type: "missing-newline" });
        });
      });
    });

    return rows;
  }, [files, shouldVirtualize]);

  const currentVirtualFile = useMemo(() => {
    const first = Math.min(firstVisibleRow, flattenedRows.length - 1);
    if (flattenedRows[first]?.type === "file-header") return null;
    for (let index = first - 1; index >= 0; index--) {
      const row = flattenedRows[index];
      if (row?.type === "file-header") {
        return getDiffFileHeading(row.data) || t("common.unknown");
      }
    }
    return (files[0] && getDiffFileHeading(files[0])) || t("common.unknown");
  }, [files, firstVisibleRow, flattenedRows, t]);

  useLayoutEffect(() => {
    if (!focusRequest) return;
    if (handledTokenRef.current === focusRequest.token) return;

    const filename = parseDiffFileId(focusRequest.fileId);
    if (!filename || filename === "/dev/null") {
      handledTokenRef.current = focusRequest.token;
      return;
    }

    if (files.length === 0) return;

    // A current path wins over a rename alias when the old name is reused.
    const focusedFile =
      files.find((file) => getDiffFilePath(file) === filename) ??
      files.find((file) => file.oldPath === filename);
    if (!focusedFile) {
      handledTokenRef.current = focusRequest.token;
      return;
    }

    if (shouldVirtualize) {
      const index = flattenedRows.findIndex(
        (row) => row.type === "file-header" && row.data === focusedFile,
      );
      if (index < 0) return;

      const list = listRef.current;
      // react-window exposes its imperative handle before the scroller element
      // is attached; `scrollToRow` then silently no-ops. Consuming the token
      // here lost deep-linked selections on first load, so wait for readiness.
      if (!list?.element) {
        if (retryTokenRef.current !== focusRequest.token) {
          retryTokenRef.current = focusRequest.token;
          retryCountRef.current = 0;
        }
        if (retryCountRef.current >= MAX_FOCUS_SCROLL_RETRIES) {
          // The list never became scrollable; stop retrying rather than spin.
          handledTokenRef.current = focusRequest.token;
          return;
        }
        retryCountRef.current += 1;
        const frame = requestAnimationFrame(() =>
          setListReadyTick((tick) => tick + 1),
        );
        return () => cancelAnimationFrame(frame);
      }

      list.scrollToRow({
        index,
        align: "start",
        behavior: "auto",
      });
      rootRef.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
      handledTokenRef.current = focusRequest.token;
      return;
    }

    const target = rootRef.current?.ownerDocument.getElementById(
      getDiffFileId(getDiffFilePath(focusedFile)),
    );
    if (!target) return;

    target.scrollIntoView({ block: "start", behavior: "auto" });
    handledTokenRef.current = focusRequest.token;
  }, [
    focusRequest,
    files,
    flattenedRows,
    listRef,
    shouldVirtualize,
    listReadyTick,
  ]);

  // Clear handled-token tracking when the request is cancelled (commit change).
  useEffect(() => {
    if (!focusRequest) {
      handledTokenRef.current = null;
    }
  }, [focusRequest]);

  // A file with no hunks — a pure rename, a mode-only or binary change —
  // otherwise renders as a heading over nothing.
  const emptyFileNote = (file: FileData) =>
    isRenamed(file)
      ? t("commits.renamedWithoutChanges")
      : t("commits.noLineChanges");

  const isMalformedDiff =
    files.length === 0 ||
    files.every(
      (file) => !file.newPath && !file.oldPath && file.hunks.length === 0,
    );

  if (!diff || diff.trim() === "") {
    return (
      <div className="space-y-2 p-4" data-testid="diff-viewer">
        {heading}
        <p className="text-sm text-muted-foreground">
          {t("commits.noChanges")}
        </p>
      </div>
    );
  }

  if (isMalformedDiff) {
    return (
      <div className="space-y-3 p-4" data-testid="diff-viewer">
        {heading}
        <Alert variant="destructive">
          <AlertDescription>{t("commits.diffParseError")}</AlertDescription>
        </Alert>
      </div>
    );
  }

  // Render virtualized view for large diffs
  if (shouldVirtualize && flattenedRows.length > 0) {
    return (
      <div ref={rootRef} className="space-y-3 p-4" data-testid="diff-viewer">
        {heading}

        {!shouldHighlight && (
          <Alert>
            <AlertDescription>
              {t("commits.largeDiffWarning", { totalLines: totalDiffLines })}
            </AlertDescription>
          </Alert>
        )}

        <div className="overflow-clip rounded-md border border-border">
          {currentVirtualFile && (
            <div className="flex h-9 items-center border-b border-border bg-muted px-3 font-mono text-xs font-semibold">
              <span dir="auto" translate="no" className="truncate">
                {currentVirtualFile}
              </span>
            </div>
          )}
          <List<Record<string, never>>
            data-testid="virtualized-diff"
            className="diff-source diff-virtualized"
            listRef={listRef}
            rowCount={flattenedRows.length}
            rowHeight={(index) => {
              const type = flattenedRows[index]?.type;
              return type === "file-header" || type === "hunk-header"
                ? HEADER_ROW_HEIGHT
                : ROW_HEIGHT;
            }}
            rowProps={{} as Record<string, never>}
            style={{ height: CONTAINER_HEIGHT, width: "100%" }}
            onRowsRendered={({ startIndex }) => setFirstVisibleRow(startIndex)}
            rowComponent={({ ariaAttributes, index, style }) => {
              const row = flattenedRows[index];
              // Keep the virtual offset and height. In-flow rows contribute
              // their intrinsic width to the shared grid column.
              const rowStyle = {
                ...style,
                position: "relative",
                width: "auto",
              } as const;

              if (row.type === "file-header") {
                const fileHeading = getDiffFileHeading(row.data);
                const filename =
                  getDiffFilePath(row.data) || t("common.unknown");
                return (
                  <div
                    {...ariaAttributes}
                    id={getDiffFileId(filename)}
                    style={rowStyle}
                    translate={fileHeading ? "no" : undefined}
                    className="diff-virtual-header flex items-center border-b border-border bg-muted/60 px-3 font-mono text-xs font-semibold"
                  >
                    {fileHeading || filename}
                  </div>
                );
              }

              if (row.type === "file-note") {
                return (
                  <div
                    {...ariaAttributes}
                    style={rowStyle}
                    className="diff-virtual-header px-3 text-xs leading-[22px] text-muted-foreground"
                  >
                    {emptyFileNote(row.data)}
                  </div>
                );
              }

              if (row.type === "missing-newline") {
                return (
                  <div
                    {...ariaAttributes}
                    style={rowStyle}
                    className="diff-virtual-header"
                  >
                    {missingNewlineLabel}
                  </div>
                );
              }

              if (row.type === "hunk-header") {
                return (
                  <div
                    {...ariaAttributes}
                    style={rowStyle}
                    className={`diff-hunk-header diff-virtual-header flex items-center font-mono ${HUNK_HEADER_CLASS}`}
                  >
                    {renderHunkHeader(row.data)}
                  </div>
                );
              }

              // Render simple line without complex Hunk component
              const change = row.data;
              const oldLine = computeOldLineNumber(change);
              const newLine = computeNewLineNumber(change);

              return (
                <div
                  {...ariaAttributes}
                  style={rowStyle}
                  data-change={change.type}
                  className="diff-virtual-line flex pr-2 font-mono text-xs leading-[22px]"
                >
                  <div className="diff-virtual-gutter flex shrink-0 pl-2">
                    <span className={LINE_NUMBER_CLASS}>
                      {oldLine > 0 ? oldLine : ""}
                    </span>
                    <span className={LINE_NUMBER_CLASS}>
                      {newLine > 0 ? newLine : ""}
                    </span>
                    <span className="w-4 shrink-0">
                      {renderLineMarker(change.type)}
                    </span>
                  </div>
                  <span translate="no" className="flex-1 whitespace-pre">
                    {isolateRtlSource(change.content)}
                  </span>
                </div>
              );
            }}
          />
        </div>
      </div>
    );
  }

  // Render non-virtualized view for small diffs (with full Diff/Hunk components)
  return (
    <div ref={rootRef} className="space-y-3 p-4" data-testid="diff-viewer">
      {heading}

      <div className="overflow-clip rounded-md border border-border">
        <div className="diff-viewer-container">
          {renderedFiles.map(({ file, tokens, renderToken }) => {
            const fileHeading = getDiffFileHeading(file);
            const filename = getDiffFilePath(file) || t("common.unknown");

            return (
              <div
                key={filename}
                id={getDiffFileId(filename)}
                className="border-b border-border last:border-b-0"
              >
                <div
                  translate={fileHeading ? "no" : undefined}
                  className="sticky top-[var(--diff-sticky-offset,0px)] z-20 flex h-9 items-center border-b border-border bg-muted/95 px-3 font-mono text-xs font-semibold backdrop-blur"
                >
                  {fileHeading || filename}
                </div>

                {file.hunks.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    {emptyFileNote(file)}
                  </p>
                ) : (
                  <Diff
                    className="diff-source"
                    codeClassName="notranslate"
                    viewType="unified"
                    diffType={file.type}
                    hunks={file.hunks}
                    tokens={tokens}
                    renderToken={renderToken}
                    widgets={Object.fromEntries(
                      Array.from(missingNewlineChanges(file), (change) => [
                        getChangeKey(change),
                        missingNewlineLabel,
                      ]),
                    )}
                    renderGutter={({ change, side, renderDefault }) => {
                      const lineNumber = renderDefault();
                      if (side === "old") return lineNumber;
                      return (
                        <span className="diff-gutter-with-marker">
                          <span>{lineNumber}</span>
                          {renderLineMarker(change.type)}
                        </span>
                      );
                    }}
                  >
                    {(hunks: HunkData[]) =>
                      hunks.flatMap((hunk) => [
                        <Decoration
                          key={`header-${hunk.content}`}
                          className={HUNK_HEADER_CLASS}
                        >
                          {renderHunkHeader(hunk)}
                        </Decoration>,
                        <Hunk key={hunk.content} hunk={hunk} />,
                      ])
                    }
                  </Diff>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
