import { posix } from "node:path";
import type { FileMap } from "@rustledger/wasm";
import type {
  ContentsResponse,
  GitEntry,
  GitTreeResponse,
} from "@/features/gitea/client/gitea-api";
import { NotFoundError, ResourceLimitReachedError } from "@/shared/errors";
import { toSafeRepoUrlPath } from "@/shared/safe-repo-path";
import {
  readGiteaFileText,
  UndecodableTextError,
  type GiteaRawFileClient,
  type GiteaTextContents,
} from "@/features/gitea/utils/gitea-file-content";
import { SOURCE_DATE } from "./source-date";
import { decodeStringLiteral } from "./plugins/collect-plugins";
import {
  type DeclarationRead,
  declarationRead,
  stockRefusesStatement,
} from "./stock-statements";
import {
  columnZeroStop,
  indentedLineRecovery,
  opensTransaction,
} from "./tag-lines";
import { withStockLines } from "./stock-lines";

/**
 * A ledger source file that is not UTF-8 text (w23-routine/011).
 *
 * The loader reads every `.bean` file in the repository, because which ones
 * the entry point reaches is only known after their includes are read. One
 * stray Latin-1 export used to fail that whole read — every report, query and
 * check, with an error naming no file — although Beancount reads only what the
 * main file includes. So an undecodable file is kept in the FileMap under this
 * marker instead: strict decoding rejects NUL, so no real file has this
 * content, and the marker survives the per-commit FileMap cache unchanged.
 * The engine parses it as an empty file (`parseableFiles`); when the entry
 * point reaches it, the parse reports an error naming it
 * (`reportUndecodableSources`).
 */
export const UNDECODABLE_SOURCE = "\0";

/**
 * Build the `FileMap` (`path -> contents`) that `@rustledger/wasm`'s
 * `Ledger.fromFiles(files, entryPoint)` consumes, by reading a ledger repo's
 * `.bean` files straight from Gitea — instead of over HTTP to the Python
 * fava_api we're replacing. This is `w4/m2/t001`.
 *
 * The fetch (`fetchBeanFileMap`) is deliberately **entry-point-agnostic**: it
 * pulls the repo's whole `.bean` tree and leaves `include` resolution to the
 * WASM engine. Because the whole `.bean`/`.beancount` tree is loaded, every
 * `.bean` include is already present; the one thing we DO resolve ourselves is
 * **non-`.bean` includes** (`include "accounts.txt"`, extensionless data
 * files) — beancount permits any extension, but those files are not in the
 * `.bean` sweep, so we scan the loaded text for their `include` targets and
 * fetch them too (transitively) or the engine reports them missing. The entry
 * point only selects/validates the parse root, so it is checked separately
 * (`requireEntryPoint`) — which is also what lets the SHA-keyed cache
 * (`foundation/clients/load-cached-ledger-file-map.ts`) store one FileMap per
 * commit shared by every entry point.
 */

/** A path the loader reads as a ledger file. */
export const BEAN_FILE_RE = /\.(bean|beancount)$/;
const TREE_PAGE_LIMIT = 100;
/** Keep one cache miss from flooding Gitea with repository-content requests. */
export const GITEA_FILE_FETCH_CONCURRENCY = 8;
/** Hard operational limits independent of subscription-tier repo quotas. */
export const MAX_LEDGER_SOURCE_FILE_BYTES = 8 * 1024 * 1024;
const MAX_LEDGER_FILE_MAP_BYTES = 32 * 1024 * 1024;
export const MAX_LEDGER_FILE_MAP_FILES = 4_096;
/** Upper bound on aggregate NFA state/path work across include glob expansion. */
export const MAX_INCLUDE_GLOB_WORK = 10_000_000;

/** One double-quoted `include` path on a line, its raw content captured. */
const INCLUDE_STRING = String.raw`"((?:[^"\\\n]|\\[^\n])*)"`;
/**
 * Beancount's `include "path"` directive. `include` must be the first token on
 * the line (a top-level directive), so a comment (`; include "x"`) or a string
 * value never matches. Only the double-quoted form exists in beancount syntax;
 * whitespace between `include` and the quote is optional (`include"x"`,
 * w31-routine/553). The file is read as committed, so its lines are stock's
 * ({@link withStockLines}): a comment holding U+2028 or a lone `\r` runs on
 * past it, and an `include` there is still comment (w31-routine/401).
 */
const INCLUDE_RE = withStockLines(
  new RegExp(String.raw`^[^\S\n]*include[^\S\n]*${INCLUDE_STRING}`, "gmu"),
);
/**
 * A column-0 line with an `include` and a quote later on it: one stock's
 * parser may read an include on past an error (`// include "x"`, `#TODO
 * include "x"`, `option "title" "t" include "x"`, w31-routine/285).
 */
const LATER_INCLUDE_RE = withStockLines(
  /^[^ \t\r\n;][^\n]*?include[^\S\r\n]*"/gmu,
);
/**
 * An indented line with an `include` and a quote after its first character:
 * one stock's parser may read an include on past an error in a dated
 * directive (`  Assets:Cash -5.00 USD include "x"`, w31-routine/289).
 */
const INDENTED_LATER_INCLUDE_RE = withStockLines(
  /^[ \t]+[^ \t\r\n;][^\n]*?include[^\S\r\n]*"/gmu,
);
/** What may follow an include's path: spaces, then a comment or the line's end. */
const NOTHING_AFTER_RE = /^[ \t\r]*(?:;|$)/u;
/** An include read past an error, written from its line's start. */
const RECOVERED_INCLUDE_RE = new RegExp(
  String.raw`^include[^\S\r\n]*${INCLUDE_STRING}`,
  "u",
);
/** A line that starts a dated directive. */
const DATED_LINE_RE = new RegExp(String.raw`^${SOURCE_DATE}\b`, "u");

/** The line of `content` that starts at `start`, without its line break. */
function lineAt(content: string, start: number): string {
  const end = content.indexOf("\n", start);
  return content.slice(start, end === -1 ? content.length : end);
}

/**
 * The first line of the dated directive the indented line that starts at
 * `start` in `content` goes on, or `undefined`: the nearest line above it that
 * is blank or starts at column 0, where that one starts with a date.
 */
function datedDirectiveAbove(
  content: string,
  start: number,
): string | undefined {
  for (let end = start - 1; end > 0;) {
    const lineStart = content.lastIndexOf("\n", end - 1) + 1;
    const line = content.slice(lineStart, end);
    if (line.trim() === "") return undefined;
    if (line[0] !== " " && line[0] !== "\t") {
      return DATED_LINE_RE.test(line) ? line : undefined;
    }
    end = lineStart - 1;
  }
  return undefined;
}

/**
 * Every `include "…"` target declared in one file's text, with the offset of
 * the line it is declared on, in source order: each line that starts with one,
 * and each include stock's parser reads past an error earlier on its line
 * (`// include "x"`, `option "title" "t" include "x"`, w31-routine/285, see
 * `columnZeroStop`). An include stock refuses is none: one with anything but
 * a `;` comment after its path (`include "a" "b"`, `include "a" # archived`,
 * `include "a" archived`, w31-routine/286), or with a declaration there (`include "a"
 * include "b"`), which is read in its place. An indented one is refused so
 * only where it goes on a dated directive (w31-routine/285): the engine loads one
 * written alone indented whatever follows its path. One run onto an indented
 * line of a dated directive (`  Assets:Cash -5.00 USD include "x"`, w31-routine/289,
 * see `indentedLineRecovery`) is read too.
 */
function includeMatches(
  content: string,
): Array<{ target: string; index: number }> {
  const found: Array<{ target: string; index: number }> = [];
  const matchedLines = new Set<number>();
  for (const match of content.matchAll(INCLUDE_RE)) {
    const index = match.index ?? 0;
    const indent = match[0].indexOf("include");
    const line = lineAt(content, index);
    if (
      !NOTHING_AFTER_RE.test(line.slice(match[0].length)) &&
      (indent === 0 || datedDirectiveAbove(content, index) !== undefined) &&
      stockRefusesStatement(line.slice(indent))
    ) {
      continue;
    }
    matchedLines.add(index);
    found.push({ target: decodeStringLiteral(match[1]!), index });
  }
  let recovered = false;
  const recover = (index: number, read: DeclarationRead | undefined) => {
    const raw =
      read === undefined
        ? undefined
        : RECOVERED_INCLUDE_RE.exec(read.line)?.[1];
    if (raw === undefined) return;
    found.push({ target: decodeStringLiteral(raw), index });
    recovered = true;
  };
  for (const match of content.matchAll(LATER_INCLUDE_RE)) {
    const index = match.index ?? 0;
    if (matchedLines.has(index)) continue;
    const line = lineAt(content, index);
    recover(index, declarationRead(line, columnZeroStop(line)));
  }
  for (const match of content.matchAll(INDENTED_LATER_INCLUDE_RE)) {
    const index = match.index ?? 0;
    if (matchedLines.has(index)) continue;
    const header = datedDirectiveAbove(content, index);
    if (header === undefined) continue;
    const line = lineAt(content, index);
    const stop = indentedLineRecovery(line, opensTransaction(header))?.stop;
    recover(index, declarationRead(line, stop));
  }
  return recovered ? found.sort((a, b) => a.index - b.index) : found;
}

/** Every `include "…"` target declared in one file's text. */
export function extractIncludeTargets(content: string): string[] {
  return includeMatches(content).map((match) => match.target);
}

/**
 * Every `include "…"` target declared in one file's text, with its 1-based
 * line. Lines are counted incrementally between matches, so a large file with
 * many includes is scanned once rather than re-split per include.
 */
export function extractIncludeDeclarations(
  content: string,
): Array<{ target: string; line: number }> {
  const declarations: Array<{ target: string; line: number }> = [];
  let line = 1;
  let scanned = 0;
  for (const { target, index } of includeMatches(content)) {
    for (let i = scanned; i < index; i += 1) {
      if (content.charCodeAt(i) === 10) line += 1;
    }
    scanned = index;
    declarations.push({ target, line });
  }
  return declarations;
}

/**
 * Whether an include target is a URL (`include "https://…"`). Includes name
 * files in the ledger repository and nothing fetches a remote target, so a URL
 * never goes through path resolution: that would collapse its `//` and look up
 * a repository path the user never wrote.
 */
export function isUrlIncludeTarget(target: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//iu.test(target);
}

/**
 * Resolve an `include` target the way beancount does — relative to the directory
 * of the file that declares it — into a normalized, repo-relative path. That
 * path is both the Gitea blob key we fetch and the key the WASM engine looks the
 * include up under, so the two agree. Glob metacharacters (`*` / `?` / `[…]`)
 * survive normalization, so the result can be a pattern.
 */
export function resolveIncludeTarget(
  includingPath: string,
  target: string,
): string {
  const joined = target.startsWith("/")
    ? target
    : posix.join(posix.dirname(includingPath), target);
  return posix.normalize(joined).replace(/^\/+/u, "");
}

/** Whether an include target is a glob pattern (`include "accounts/*.txt"`). */
export function isGlob(target: string): boolean {
  return /[*?[]/u.test(target);
}

/** Run repository-content reads with a fixed number of in-flight requests. */
async function fetchPathsWithBoundedConcurrency(
  paths: readonly string[],
  fetchPath: (path: string) => Promise<void>,
): Promise<void> {
  let nextIndex = 0;
  let stopped = false;
  const workers = Array.from(
    { length: Math.min(GITEA_FILE_FETCH_CONCURRENCY, paths.length) },
    async () => {
      while (!stopped && nextIndex < paths.length) {
        const index = nextIndex;
        nextIndex += 1;
        try {
          await fetchPath(paths[index]);
        } catch (error) {
          stopped = true;
          throw error;
        }
      }
    },
  );
  await Promise.all(workers);
}

export interface GlobMatcher {
  test(path: string): boolean;
  estimatedWork(path: string): number;
}

export class GlobWorkBudget {
  private used = 0;

  public test(pattern: GlobMatcher, path: string): boolean {
    const work = pattern.estimatedWork(path);
    const next = this.used + work;
    if (!Number.isSafeInteger(next) || next > MAX_INCLUDE_GLOB_WORK) {
      throw new ResourceLimitReachedError(
        "Ledger include glob work units",
        MAX_INCLUDE_GLOB_WORK,
        Number.isSafeInteger(next) ? next : Number.MAX_SAFE_INTEGER,
      );
    }
    this.used = next;
    return pattern.test(path);
  }
}

type GlobToken =
  | { type: "literal"; value: string }
  | { type: "one" }
  | { type: "star" }
  | { type: "globstar" }
  | { type: "globstar-directory" }
  | {
      type: "class";
      negated: boolean;
      ranges: Array<readonly [string, string]>;
    };

function classMatches(
  token: Extract<GlobToken, { type: "class" }>,
  char: string,
): boolean {
  const codePoint = char.codePointAt(0) ?? -1;
  const included = token.ranges.some(([start, end]) => {
    const startPoint = start.codePointAt(0) ?? -1;
    const endPoint = end.codePointAt(0) ?? -1;
    return codePoint >= startPoint && codePoint <= endPoint;
  });
  return token.negated ? !included : included;
}

/**
 * Compile a beancount-style include glob to a bounded, non-backtracking
 * matcher. It matches Python's `glob.glob(..., recursive=True)`: `*` stays
 * within one path segment, a `**` that is a whole segment crosses segments
 * (any other run of stars is a `*`), `?` consumes one non-`/` character, and
 * `[…]` / `[!…]` are character classes. Like Python's, no
 * wildcard matches the leading `.` of a file or directory name; only a literal
 * `.` that starts a pattern part does (`y/*.bean` and `y/*.*` skip
 * `y/.draft.bean`, `y/.*.bean` matches it).
 *
 * This intentionally does not use RegExp. A user-controlled pattern such as
 * `a*a*a*…b` causes exponential backtracking in JavaScript's regex engine and
 * can freeze the API event loop. The NFA simulation below evaluates at most
 * `(tokens + 1) * path.length` states.
 *
 * Returns `null` for a malformed or over-budget pattern. The caller skips it
 * and lets the ledger engine surface its ordinary "matched no files" error.
 */
export function globToRegExp(glob: string): GlobMatcher | null {
  // Include patterns are ledger-controlled. Bound matcher state size and
  // wildcard count before evaluating them synchronously over a repo tree.
  const wildcardCount = [...glob].filter(
    (char) => char === "?" || char === "*" || char === "[",
  ).length;
  if (glob.length > 1024 || wildcardCount > 64) {
    return null;
  }
  const chars = [...glob];
  const tokens: GlobToken[] = [];
  let i = 0;
  while (i < chars.length) {
    const c = chars[i];
    if (c === "*") {
      let end = i + 1;
      while (chars[end] === "*") end += 1;
      // Only a `**` that is a whole path part spans folders, as in Python's
      // glob; `txns/**.bean`, `txns/2**/` and `***` match as `*` (w31-routine/247).
      const wholePart =
        end - i === 2 &&
        (i === 0 || chars[i - 1] === "/") &&
        (end === chars.length || chars[end] === "/");
      if (wholePart) {
        if (chars[end] === "/") {
          tokens.push({ type: "globstar-directory" });
          i = end + 1;
        } else {
          tokens.push({ type: "globstar" });
          i = end;
        }
        continue;
      }
      tokens.push({ type: "star" });
      i = end;
      continue;
    }
    if (c === "?") {
      tokens.push({ type: "one" });
      i += 1;
      continue;
    }
    if (c === "[") {
      let j = i + 1;
      let negated = false;
      if (chars[j] === "!") {
        negated = true;
        j += 1;
      }
      const classChars: string[] = [];
      while (j < chars.length && chars[j] !== "]") {
        classChars.push(chars[j]);
        j += 1;
      }
      if (j < chars.length && classChars.length > 0) {
        const ranges: Array<readonly [string, string]> = [];
        for (
          let classIndex = 0;
          classIndex < classChars.length;
          classIndex += 1
        ) {
          const start = classChars[classIndex];
          if (
            classChars[classIndex + 1] === "-" &&
            classIndex + 2 < classChars.length
          ) {
            const end = classChars[classIndex + 2];
            if ((start.codePointAt(0) ?? 0) > (end.codePointAt(0) ?? 0)) {
              return null;
            }
            ranges.push([start, end]);
            classIndex += 2;
          } else {
            ranges.push([start, start]);
          }
        }
        tokens.push({ type: "class", negated, ranges });
        i = j + 1;
        continue;
      }
      tokens.push({ type: "literal", value: "[" });
      i += 1;
      continue;
    }
    tokens.push({ type: "literal", value: c });
    i += 1;
  }

  // A `**/` stands for whole folders, so it is passed over only where a path
  // part starts: `t/**/b.bean` never matches `t/q1/ab.bean` (w31-routine/247).
  const addEpsilonClosure = (
    states: Set<number>,
    segmentStart: boolean,
  ): void => {
    for (let index = 0; index < tokens.length; index += 1) {
      if (!states.has(index)) continue;
      const type = tokens[index].type;
      if (
        type === "star" ||
        type === "globstar" ||
        (type === "globstar-directory" && segmentStart)
      ) {
        states.add(index + 1);
      }
    }
  };

  // Python's glob reads a hidden name only for a pattern part that starts
  // with a literal `.`: `*.*` skips `.old.bean`, where `*` matching nothing
  // let the `.` after it take the name's leading dot (w31-routine/247).
  const startsPart = tokens.map((_, index) => {
    const before = tokens[index - 1];
    return (
      before === undefined ||
      before.type === "globstar-directory" ||
      (before.type === "literal" && before.value === "/")
    );
  });

  return {
    estimatedWork(path: string): number {
      return (tokens.length + 1) * ([...path].length + 1);
    },
    test(path: string): boolean {
      let states = new Set<number>([0]);
      addEpsilonClosure(states, true);
      let segmentStart = true;
      for (const char of path) {
        const hiddenLead = segmentStart && char === ".";
        segmentStart = char === "/";
        const next = new Set<number>();
        for (const state of states) {
          const token = tokens[state];
          if (token === undefined) continue;
          if (token.type === "literal" && token.value === char) {
            if (!hiddenLead || startsPart[state]) next.add(state + 1);
          } else if (hiddenLead) {
            continue;
          } else if (token.type === "one" && char !== "/") {
            next.add(state + 1);
          } else if (
            token.type === "class" &&
            char !== "/" &&
            classMatches(token, char)
          ) {
            next.add(state + 1);
          } else if (token.type === "star" && char !== "/") {
            next.add(state);
          } else if (token.type === "globstar") {
            next.add(state);
          } else if (token.type === "globstar-directory") {
            next.add(state);
            if (char === "/") next.add(state + 1);
          }
        }
        states = next;
        addEpsilonClosure(states, segmentStart);
        if (states.size === 0) return false;
      }
      return states.has(tokens.length);
    },
  };
}

/**
 * The paths of `paths` a glob include reaches, sorted: those Python's
 * `glob.glob(resolved, recursive=True)` gives, and none for a pattern
 * {@link globToRegExp} does not read.
 */
export function includeGlobMatches(
  resolved: string,
  paths: readonly string[],
  budget: GlobWorkBudget,
): string[] {
  const pattern = globToRegExp(resolved);
  if (!pattern) return [];
  return paths.filter((path) => budget.test(pattern, path)).sort();
}

/** Default ledger parse root (see the Python service's `clone_and_load_beanfile`). */
export const DEFAULT_ENTRY_POINT = "main.bean";

/** The narrow slice of the generated Gitea client this loader depends on. */
export interface GiteaReposContentClient extends GiteaRawFileClient {
  getTree(
    owner: string,
    repo: string,
    sha: string,
    query?: { recursive?: boolean; page?: number; per_page?: number },
  ): Promise<{ data: GitTreeResponse }>;
  repoGetContents(
    owner: string,
    repo: string,
    filepath: string,
    query?: { ref?: string },
  ): Promise<{
    data: Omit<ContentsResponse, "content" | "encoding"> & GiteaTextContents;
  }>;
}

export interface GiteaClientLike {
  repos: GiteaReposContentClient;
}

export interface LoadLedgerOptions {
  /** commit/branch/tag to read; defaults to `"HEAD"`. Prefer a resolved SHA. */
  ref?: string;
  /** ledger entry point (must exist among the `.bean` files); defaults to `"main.bean"`. */
  entryPoint?: string;
}

export interface LoadedLedger {
  files: FileMap;
  entryPoint: string;
  /**
   * The entry point plus only the files transitively reachable through its
   * `include` directives. `files` intentionally contains the repo-wide bean
   * sweep for SHA caching; callers that expose or accept ledger source paths
   * must use this closure so an unreferenced scratch file cannot become a
   * write target whose entries disappear from reports.
   */
  sourceFiles: string[];
  /**
   * Every blob path in the repo at this ref (`.bean` AND non-`.bean` — e.g.
   * committed receipt PDFs), as the real inventory of files that exist. The
   * WASM engine has no filesystem, so `document`/`option "documents"` existence
   * is validated against THIS set (see `document-validation.ts` and
   * `document-discovery.ts`), not the engine's own (always-failing) filesystem
   * check.
   */
  repoPaths: string[];
  /**
   * The commit the files were read at (`HEAD` only when the tree named none),
   * so a later read of a file the map lacks sees the same snapshot.
   */
  ref: string;
}

/**
 * List every tree entry across pages (recursive), bounded for safety. Also
 * what the ledger size limit sums (`core/ledger-size.ts`).
 */
export async function listAllTreeEntries(
  client: { repos: Pick<GiteaReposContentClient, "getTree"> },
  owner: string,
  repo: string,
  ref: string,
): Promise<{ entries: GitEntry[]; resolvedRef: string }> {
  const entries: GitEntry[] = [];
  let page = 1;
  let truncated = true;
  let resolvedRef = ref;
  while (truncated && page <= TREE_PAGE_LIMIT) {
    const response = await client.repos.getTree(owner, repo, resolvedRef, {
      recursive: true,
      page,
      per_page: 1000,
    });
    // The first tree response resolves a floating HEAD/branch to a commit SHA.
    // Pin every subsequent page and content read to that same snapshot.
    if (page === 1 && response.data.sha) resolvedRef = response.data.sha;
    entries.push(...(response.data.tree ?? []));
    truncated = response.data.truncated === true;
    page += 1;
  }
  if (truncated) {
    throw new Error("Gitea tree listing exceeded the pagination safety bound");
  }
  return { entries, resolvedRef };
}

/**
 * Reads repository blobs at one ref into a FileMap under the loader's caps: a
 * file over {@link MAX_LEDGER_SOURCE_FILE_BYTES}, a map over
 * {@link MAX_LEDGER_FILE_MAP_BYTES} or one of more than
 * {@link MAX_LEDGER_FILE_MAP_FILES} files is refused. What the map already
 * holds counts against them. `sizeByPath`, the tree's declared blob sizes,
 * lets a batch be refused before any of it is fetched.
 */
class RepoFileReader {
  loadedBytes = 0;
  loadedFileCount = 0;
  private readonly contentsQuery: { ref: string } | undefined;

  constructor(
    private readonly client: GiteaClientLike,
    private readonly owner: string,
    private readonly repo: string,
    ref: string,
    readonly files: FileMap,
    readonly sizeByPath: ReadonlyMap<string, number> = new Map(),
  ) {
    // Gitea's `contents` endpoint does not resolve symbolic `HEAD`; normally
    // the tree response supplies its concrete SHA. Retain the old omission
    // only for non-conforming mocks/servers that omit `GitTreeResponse.sha`.
    this.contentsQuery = ref === "HEAD" ? undefined : { ref };
    for (const content of Object.values(files)) {
      if (content !== UNDECODABLE_SOURCE) {
        this.loadedBytes += Buffer.byteLength(content, "utf-8");
      }
      this.loadedFileCount += 1;
    }
  }

  fetchAll(paths: readonly string[]): Promise<void> {
    return fetchPathsWithBoundedConcurrency(paths, (path) => this.fetch(path));
  }

  private async fetch(path: string): Promise<void> {
    // The generated client splices the path RAW into the URL, so a legally
    // named file containing a URL metacharacter (`budget#1.bean`, `q?.bean`)
    // would truncate/rewrite the request and fail the whole FileMap load —
    // encode each segment like every other Gitea content read (see
    // safe-repo-path.ts). The FileMap keeps the RAW path as its key.
    const urlPath = toSafeRepoUrlPath(path);
    const contents = await this.client.repos.repoGetContents(
      this.owner,
      this.repo,
      urlPath,
      this.contentsQuery,
    );
    let text: string;
    try {
      text = await readGiteaFileText(
        this.client.repos,
        this.owner,
        this.repo,
        urlPath,
        contents.data,
        this.contentsQuery,
        { maxBytes: MAX_LEDGER_SOURCE_FILE_BYTES, requireUtf8: true },
      );
    } catch (error) {
      // One undecodable file must not make the whole ledger unreadable; the
      // parse reports it only if the entry point reaches it (w23-routine/011).
      if (!(error instanceof UndecodableTextError)) throw error;
      this.loadedFileCount += 1;
      this.files[path] = UNDECODABLE_SOURCE;
      return;
    }
    const nextBytes = this.loadedBytes + Buffer.byteLength(text, "utf-8");
    if (nextBytes > MAX_LEDGER_FILE_MAP_BYTES) {
      throw new ResourceLimitReachedError(
        "Ledger source bytes",
        MAX_LEDGER_FILE_MAP_BYTES,
        nextBytes,
      );
    }
    this.loadedBytes = nextBytes;
    this.loadedFileCount += 1;
    this.files[path] = text;
  }
}

/**
 * Fetch every repository file an `include` in the reader's map reaches that
 * the map lacks: beancount permits any extension (`include "accounts.txt"`,
 * extensionless data files), and an included file may itself `include`, so
 * this resolves transitively. Only paths that exist in the repo blob
 * inventory are fetched; a missing target is left for the engine to report.
 * The WASM engine expands globs against the FileMap, so a glob target loads
 * ALL matching repo blobs (else the pattern matches nothing). A path in
 * `excluded` is never fetched. The walk reads the includes of the files in
 * `from` (default: every file in the map), then of each file it fetched, so a
 * caller whose other files were walked already names only the ones that
 * changed.
 *
 * Like stock, an include chain has no depth limit: each pass reads one more
 * level, so a chain of non-`.bean` files 102 deep takes 102 passes, where a
 * bound on passes left the 101st file unread and the engine reported it
 * missing (w31-routine/461). The walk still ends: a pass fetches only paths
 * the map lacks, every fetch adds its path or throws, and
 * {@link MAX_LEDGER_FILE_MAP_FILES} refuses the map's growth past its cap, so
 * depth changes how many reads run in sequence, never how many run in all.
 * The engine cannot load as deep as the walk reads: a file more than
 * `MAX_INCLUDE_DEPTH` includes below the entry point is refused before the
 * engine runs (`include-depth.ts`, w31-routine/462), not here, since this walk
 * starts from every file in the map, not from the entry point.
 */
async function fetchReachedIncludes(
  reader: RepoFileReader,
  repoPaths: readonly string[],
  options: { from?: Iterable<string>; excluded?: ReadonlySet<string> } = {},
): Promise<void> {
  const { files, sizeByPath } = reader;
  const excluded = options.excluded ?? new Set<string>();
  const repoSet = new Set(repoPaths);
  const globBudget = new GlobWorkBudget();
  const processedIncludes = new Set<string>();
  const fetchable = (path: string): boolean =>
    !Object.hasOwn(files, path) && !excluded.has(path);
  let scan = [...(options.from ?? Object.keys(files))];
  while (scan.length > 0) {
    const missing = new Set<string>();
    let declaredMissingBytes = 0;
    const addMissing = (path: string): void => {
      if (missing.has(path)) return;
      const declaredBytes = sizeByPath.get(path) ?? 0;
      if (declaredBytes > MAX_LEDGER_SOURCE_FILE_BYTES) {
        throw new ResourceLimitReachedError(
          "Ledger source file bytes",
          MAX_LEDGER_SOURCE_FILE_BYTES,
          declaredBytes,
        );
      }
      const nextDeclaredBytes = declaredMissingBytes + declaredBytes;
      if (reader.loadedBytes + nextDeclaredBytes > MAX_LEDGER_FILE_MAP_BYTES) {
        throw new ResourceLimitReachedError(
          "Ledger source bytes",
          MAX_LEDGER_FILE_MAP_BYTES,
          reader.loadedBytes + nextDeclaredBytes,
        );
      }
      if (
        reader.loadedFileCount + missing.size + 1 >
        MAX_LEDGER_FILE_MAP_FILES
      ) {
        throw new ResourceLimitReachedError(
          "Ledger source file count",
          MAX_LEDGER_FILE_MAP_FILES,
          reader.loadedFileCount + missing.size + 1,
        );
      }
      declaredMissingBytes = nextDeclaredBytes;
      missing.add(path);
    };
    for (const path of scan) {
      if (!Object.hasOwn(files, path)) continue;
      for (const target of extractIncludeTargets(files[path])) {
        const includeKey = `${path}\0${target}`;
        if (processedIncludes.has(includeKey)) continue;
        processedIncludes.add(includeKey);
        if (isUrlIncludeTarget(target)) continue;
        const resolved = resolveIncludeTarget(path, target);
        if (isGlob(resolved)) {
          const pattern = globToRegExp(resolved);
          // A malformed glob compiles to null → load nothing; the engine reports
          // a normal "no match" ledger error rather than throwing.
          if (pattern) {
            for (const repoPath of repoPaths) {
              if (fetchable(repoPath) && globBudget.test(pattern, repoPath)) {
                addMissing(repoPath);
              }
            }
          }
        } else if (fetchable(resolved) && repoSet.has(resolved)) {
          addMissing(resolved);
        }
      }
    }
    scan = [...missing];
    await reader.fetchAll(scan);
  }
}

/**
 * Complete a projected FileMap (a load's files with a write's overlays
 * applied) with the repository files its includes reach, read at the load's
 * `ref`, as the load after the commit would (w31-routine/022). The committed load
 * fetched only the non-`.bean` files the committed includes reach, so an
 * include a write adds of an existing `.txt`, `.ldg` or extensionless file
 * previewed "Included file not found". Only the `written` files can reach
 * anything new, since the load walked the rest; a path in `deleted` stays
 * deleted. The map's own keys keep their order; fetched files follow, sorted.
 */
export async function fetchProjectedIncludes(
  client: GiteaClientLike,
  owner: string,
  repo: string,
  projection: {
    files: FileMap;
    repoPaths: readonly string[];
    ref: string;
    written: ReadonlySet<string>;
    deleted: ReadonlySet<string>;
  },
): Promise<FileMap> {
  const { repoPaths, ref, written, deleted } = projection;
  const files = Object.assign(Object.create(null), projection.files) as FileMap;
  const projected = Object.keys(files);
  await fetchReachedIncludes(
    new RepoFileReader(client, owner, repo, ref, files),
    repoPaths,
    { from: written, excluded: deleted },
  );
  if (Object.keys(files).length === projected.length) return projection.files;
  const known = new Set(projected);
  const ordered = Object.create(null) as FileMap;
  for (const path of projected) ordered[path] = files[path];
  for (const path of Object.keys(files)
    .filter((key) => !known.has(key))
    .sort())
    ordered[path] = files[path];
  return ordered;
}

/**
 * Fetch every `.bean`/`.beancount` file in a ledger repo at `ref` into a
 * FileMap. Entry-point-agnostic — the result is a pure function of
 * `(owner, repo, ref)`, which is what makes it cacheable per commit SHA.
 */
export async function fetchBeanFileMap(
  client: GiteaClientLike,
  owner: string,
  repo: string,
  ref: string = "HEAD",
): Promise<{ files: FileMap; repoPaths: string[]; ref: string }> {
  const { entries: treeEntries, resolvedRef } = await listAllTreeEntries(
    client,
    owner,
    repo,
    ref,
  );
  // Every blob path in the repo — the real file inventory (used to validate
  // `document` existence, since the WASM engine has no filesystem).
  const repoBlobEntries = treeEntries.filter(
    (entry): entry is GitEntry & { path: string } =>
      entry.type === "blob" && typeof entry.path === "string",
  );
  const repoPaths = repoBlobEntries.map((entry) => entry.path);
  const sizeByPath = new Map(
    repoBlobEntries
      .filter((entry) => typeof entry.size === "number" && entry.size >= 0)
      .map((entry) => [entry.path, entry.size as number]),
  );
  const beanPaths = repoPaths.filter((path) => BEAN_FILE_RE.test(path));
  if (beanPaths.length > MAX_LEDGER_FILE_MAP_FILES) {
    throw new ResourceLimitReachedError(
      "Ledger source file count",
      MAX_LEDGER_FILE_MAP_FILES,
      beanPaths.length,
    );
  }
  const declaredBeanBytes = beanPaths.reduce(
    (sum, path) => sum + (sizeByPath.get(path) ?? 0),
    0,
  );
  const declaredOversizedBean = beanPaths.find(
    (path) => (sizeByPath.get(path) ?? 0) > MAX_LEDGER_SOURCE_FILE_BYTES,
  );
  if (declaredOversizedBean !== undefined) {
    throw new ResourceLimitReachedError(
      "Ledger source file bytes",
      MAX_LEDGER_SOURCE_FILE_BYTES,
      sizeByPath.get(declaredOversizedBean) ?? 0,
    );
  }
  if (declaredBeanBytes > MAX_LEDGER_FILE_MAP_BYTES) {
    throw new ResourceLimitReachedError(
      "Ledger source bytes",
      MAX_LEDGER_FILE_MAP_BYTES,
      declaredBeanBytes,
    );
  }

  const files = Object.create(null) as FileMap;
  const reader = new RepoFileReader(
    client,
    owner,
    repo,
    resolvedRef,
    files,
    sizeByPath,
  );
  await reader.fetchAll(beanPaths);
  // Every `.bean` file is loaded; pull in the non-`.bean` files their
  // includes reach (`include "accounts.txt"`, `include "accounts/*.txt"`).
  await fetchReachedIncludes(reader, repoPaths);

  // Return the FileMap with DETERMINISTIC key order (sorted). Blobs are fetched
  // in parallel, so raw insertion order follows network-completion order — which
  // makes the source-slice file-walk (and thus cross-file duplicate-entry
  // resolution) non-deterministic. Sorting pins it to a stable order.
  const orderedFiles = Object.create(null) as FileMap;
  for (const path of Object.keys(files).sort())
    orderedFiles[path] = files[path];

  return { files: orderedFiles, repoPaths, ref: resolvedRef };
}

/**
 * Assert that `entryPoint` exists in the FileMap.
 *
 * @throws NotFoundError if the entry point is not among the repo's `.bean` files.
 */
export function requireEntryPoint(
  files: FileMap,
  owner: string,
  repo: string,
  entryPoint: string,
): void {
  if (!Object.hasOwn(files, entryPoint)) {
    throw new NotFoundError(
      "Ledger entry point",
      `${owner}/${repo}:${entryPoint}`,
    );
  }
}

/**
 * Compute the deterministic include closure for one entry point from an
 * already-loaded FileMap. Missing and malformed targets are left for the
 * ledger engine to report; only files that actually exist in the map are
 * returned. Cycles are safe because every path is visited at most once.
 */
export function collectSourceFiles(
  files: FileMap,
  entryPoint: string,
): string[] {
  const filePaths = Object.keys(files);
  const visited = new Set<string>();
  const pending = [entryPoint];
  const globBudget = new GlobWorkBudget();

  while (pending.length > 0) {
    const path = pending.pop();
    if (path === undefined || visited.has(path) || !Object.hasOwn(files, path))
      continue;
    visited.add(path);

    for (const target of extractIncludeTargets(files[path] ?? "")) {
      if (isUrlIncludeTarget(target)) continue;
      const resolved = resolveIncludeTarget(path, target);
      if (isGlob(resolved)) {
        const pattern = globToRegExp(resolved);
        if (!pattern) continue;
        for (const candidate of filePaths) {
          if (!visited.has(candidate) && globBudget.test(pattern, candidate)) {
            pending.push(candidate);
          }
        }
      } else if (!visited.has(resolved) && Object.hasOwn(files, resolved)) {
        pending.push(resolved);
      }
    }
  }

  return [...visited].sort();
}

/** Approximate serialized payload bytes for Redis cache admission decisions. */
export function ledgerFileMapPayloadBytes(
  files: FileMap,
  repoPaths: readonly string[],
): number {
  let total = 0;
  for (const [path, content] of Object.entries(files)) {
    total += Buffer.byteLength(path, "utf-8");
    total += Buffer.byteLength(content, "utf-8");
  }
  for (const path of repoPaths) total += Buffer.byteLength(path, "utf-8");
  return total;
}

/**
 * Load a ledger repo's `.bean`/`.beancount` files from Gitea into a FileMap
 * plus its entry point, ready for the rustledger engine.
 *
 * @throws NotFoundError if the entry point is not among the repo's `.bean` files.
 */
export async function loadLedgerFileMap(
  client: GiteaClientLike,
  owner: string,
  repo: string,
  options: LoadLedgerOptions = {},
): Promise<LoadedLedger> {
  const ref = options.ref ?? "HEAD";
  const entryPoint = options.entryPoint ?? DEFAULT_ENTRY_POINT;

  const loaded = await fetchBeanFileMap(client, owner, repo, ref);
  const { files, repoPaths } = loaded;
  requireEntryPoint(files, owner, repo, entryPoint);
  const sourceFiles = collectSourceFiles(files, entryPoint);

  return { files, entryPoint, sourceFiles, repoPaths, ref: loaded.ref };
}
