import { posix } from "path";
import { BadUserInputError } from "@/shared/errors";
import type { LineEdit } from "./bean-check-errors";
import { splitByteOrderMark } from "./byte-order-mark";
import { isSkippedLine } from "./skipped-line";
import { withStrayQuotesMasked } from "./stray-quotes";

/**
 * `include` lines as the ledger service loads them: a target resolves against
 * the directory of the file that declares it, and may be a glob (w23-routine/029).
 * The ledger service's `resolveIncludeTarget`/`globToRegExp` in
 * `backend-cluster/ledger/src/foundation/rustledger/file-map-loader.ts` are the
 * reference; packages share no code, so the rule is restated here.
 */

/** One `include` line split around its target. */
export interface IncludeLine {
  prefix: string;
  target: string;
  quote: '"' | "'" | "";
  suffix: string;
}

/**
 * Decode Beancount's string-literal escapes as the ledger service's
 * `decodeStringLiteral` (`collect-plugins.ts`) decodes them: `\n`, `\t`, `\r`,
 * `\\` and `\"` map to their control/literal characters, and any other
 * `\<char>` drops the backslash and keeps the following character.
 */
function decodeStringLiteral(raw: string): string {
  let out = "";
  let escaped = false;
  for (const ch of raw) {
    if (escaped) {
      if (ch === "n") out += "\n";
      else if (ch === "t") out += "\t";
      else if (ch === "r") out += "\r";
      else out += ch;
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Escape a Beancount double-quoted string literal so control characters and
 * quotes stay single-line and parse back via {@link decodeStringLiteral}.
 */
function encodeStringLiteral(value: string): string {
  return value.replace(/[\\"\n\r\t]/g, (ch) => {
    if (ch === "\n") return "\\n";
    if (ch === "\r") return "\\r";
    if (ch === "\t") return "\\t";
    return `\\${ch}`;
  });
}

/**
 * Double-quoted `include` line as Beancount reads one: horizontal whitespace
 * before `"` is optional (`include"..."`, w31-routine/553), only spaces and a
 * `;` comment (running over U+2028, U+2029, and lone `\r` to the `\n`) may
 * follow, and a trailing `\r` from CRLF is kept in the suffix.
 */
const DOUBLE_QUOTED_INCLUDE_LINE =
  /^([ \t]*include[ \t]*)"((?:[^"\\]|\\[^\n])*)"([ \t]*(?:;[^\n]*)?\r?)$/;
/** Legacy single-quoted or bare `include` line: whitespace after `include` stays required so words like `included` never match. */
const OTHER_INCLUDE_LINE =
  /^([ \t]*include[ \t]+)(?:'([^']+)'|([^"'\s]\S*))([ \t]*(?:;[^\n]*)?\r?)$/;

export function parseIncludeLine(line: string): IncludeLine | null {
  const doubled = line.match(DOUBLE_QUOTED_INCLUDE_LINE);
  if (doubled) {
    const [, prefix, target, suffix] = doubled;
    return {
      prefix: prefix!,
      target: decodeStringLiteral(target!),
      quote: '"',
      suffix: suffix!,
    };
  }
  const other = line.match(OTHER_INCLUDE_LINE);
  if (!other) return null;
  const [, prefix, single, bare, suffix] = other;
  return {
    prefix: prefix!,
    target: (single ?? bare)!,
    quote: single !== undefined ? "'" : "",
    suffix: suffix!,
  };
}

/**
 * Whether a Beancount double-quoted string is still open after `line`, given
 * whether one was open at its start: `\"` and `\\` escape inside strings;
 * outside strings, `;` starts a comment running to the end of the line, and a
 * line Beancount skips whole (`isSkippedLine`: a `*` org-mode heading, a `#`
 * line, and the rest, w31-routine/099) opens no string.
 */
function endsInsideString(line: string, startsInside: boolean): boolean {
  if (!startsInside && isSkippedLine(line)) return false;
  let inside = startsInside;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (inside) {
      if (char === "\\") i += 1;
      else if (char === '"') inside = false;
    } else if (char === '"') {
      inside = true;
    } else if (char === ";") {
      break;
    }
  }
  return inside;
}

/** One `document` directive's header split around its filename string. */
interface DocumentLine {
  prefix: string;
  target: string;
  suffix: string;
}

/**
 * A `document` header: optional leading horizontal whitespace (Beancount
 * recovers indented `document` lines), a date as the lexer reads it
 * (`2026/08/30`, `2026-8-30`, and `02026-08-30` too, w31-routine/106,
 * w31-routine/258), optional horizontal whitespace before `document`
 * (`2026-01-15document`, w31-routine/571), required horizontal whitespace
 * before the account, then the filename as a one-line double-quoted string.
 * Its tags, links and comment are the suffix.
 */
const DOCUMENT_LINE =
  /^([ \t]*\d{4,}[-/]\d+[-/]\d+[ \t]*document[ \t]+[^\s"]+[ \t]*)"((?:[^"\\]|\\[^\n])*)"([^\n]*)$/;

function parseDocumentLine(line: string): DocumentLine | null {
  const match = line.match(DOCUMENT_LINE);
  if (!match) return null;
  const [, prefix, target, suffix] = match;
  return {
    prefix: prefix!,
    target: decodeStringLiteral(target!),
    suffix: suffix!,
  };
}

/** Writes `target` as the line's filename, escaped so it parses back intact. */
export function formatDocumentLine(line: DocumentLine, target: string): string {
  return `${line.prefix}"${encodeStringLiteral(target)}"${line.suffix}`;
}

/** One `option "<name>" "<value>"` line split around its value string. */
interface OptionLine {
  prefix: string;
  name: string;
  value: string;
  suffix: string;
}

/**
 * An `option` line as Beancount applies one (the ledger service's
 * `OPTION_LINE_RE` / `scanDirectives`): indentation and the spaces between
 * the keyword and its two strings are optional, only spaces and a `;` comment
 * (running over U+2028, U+2029, and lone `\r` to the `\n`) may follow the
 * value, and a trailing `\r` from CRLF is kept in the suffix.
 */
const OPTION_LINE =
  /^([ \t]*option[ \t]*"((?:[^"\\]|\\[^\n])*)"[ \t]*)"((?:[^"\\]|\\[^\n])*)"([ \t]*(?:;[^\n]*)?\r?)$/;

function parseOptionLine(line: string): OptionLine | null {
  const match = line.match(OPTION_LINE);
  if (!match) return null;
  const [, prefix, name, value, suffix] = match;
  return {
    prefix: prefix!,
    name: decodeStringLiteral(name!),
    value: decodeStringLiteral(value!),
    suffix: suffix!,
  };
}

/** Writes `value` as the option's value, escaped so it parses back intact. */
export function formatOptionLine(line: OptionLine, value: string): string {
  return `${line.prefix}"${encodeStringLiteral(value)}"${line.suffix}`;
}

/**
 * The filename a `document` line in a file moving from `oldPath` to `newPath`
 * must read to name the same repository file, or `undefined` when it needs no
 * rewrite. Beancount resolves a relative filename against the directory of
 * the file that declares it, as it does an include (w31-routine/133), so a move to
 * another folder points it elsewhere. A root-anchored or URL filename, one
 * that resolves the same from both folders, and one that names no file in
 * the repository (`exists`) are left as written: the last names nothing to
 * keep.
 */
export function movedDocumentTarget(
  oldPath: string,
  newPath: string,
  target: string,
  exists: (path: string) => boolean,
): string | undefined {
  if (!target || target.startsWith("/") || isUrlTarget(target)) return;
  const before = resolveIncludeTarget(oldPath, target);
  if (before === resolveIncludeTarget(newPath, target) || !exists(before))
    return;
  return includeTargetFor(newPath, before, target);
}

/**
 * `content`, a file at `path` that stays where it is, with each `document`
 * filename naming a file in `moves` (old repository path to new) rewritten to
 * name it where it moves (w31-routine/181). The filename resolves from `path`'s folder
 * as {@link movedDocumentTarget} resolves it, and the rewrite keeps its form:
 * root-anchored, `./` or relative. A URL names nothing to move.
 */
export function refileDocuments(
  path: string,
  content: string,
  moves: ReadonlyMap<string, string>,
): string {
  if (moves.size === 0) return content;
  return scanIncludeLines(content)
    .map(({ line, document }) => {
      if (!document?.target || isUrlTarget(document.target)) return line;
      const to = moves.get(resolveIncludeTarget(path, document.target));
      return to === undefined
        ? line
        : formatDocumentLine(
            document,
            includeTargetFor(path, to, document.target),
          );
    })
    .join("\n");
}

interface ScannedIncludeLine {
  line: string;
  index: number;
  include: IncludeLine | null;
  /** The line's `document` directive, read under the same rules (w31-routine/133). */
  document: DocumentLine | null;
  /** The line's `option` directive, read under the same rules (w31-routine/214). */
  option: OptionLine | null;
}

/**
 * Walk `content` line by line while tracking Beancount multiline string state,
 * so lines that start inside an open `"..."` string never produce an
 * `include`, `document` or `option` directive (w31-routine/097). A `"` Beancount's
 * lexer reads inside an invalid token (`"Dell 27" Monitor"`) opens no string
 * (`withStrayQuotesMasked`, w31-routine/266). Line 1 is read past a
 * leading byte-order mark, as the engine reads it (w31-routine/100); the mark stays at
 * the front of that line and of its directive's `prefix`, so joining the lines
 * or rewriting the directive keeps the file's bytes.
 */
export function scanIncludeLines(content: string): ScannedIncludeLine[] {
  const { bom, text } = splitByteOrderMark(content);
  const lines = text.split("\n");
  const read = withStrayQuotesMasked(text).split("\n");
  let inString = false;
  return lines.map((line, index) => {
    const include = inString ? null : parseIncludeLine(line);
    const document = inString || include ? null : parseDocumentLine(line);
    const option =
      inString || include || document ? null : parseOptionLine(line);
    inString = endsInsideString(read[index]!, inString);
    if (index > 0 || !bom) return { line, index, include, document, option };
    return {
      line: bom + line,
      index,
      include: include && { ...include, prefix: bom + include.prefix },
      document: document && { ...document, prefix: bom + document.prefix },
      option: option && { ...option, prefix: bom + option.prefix },
    };
  });
}

/** Writes `target` into the line's place, escaped so it parses back intact. */
export function formatIncludeLine(line: IncludeLine, target: string): string {
  const quote =
    line.quote === '"' || /[\s"'\\;]/.test(target) ? '"' : line.quote;
  const written =
    quote === '"'
      ? `"${encodeStringLiteral(target)}"`
      : `${quote}${target}${quote}`;
  return `${line.prefix}${written}${line.suffix}`;
}

/**
 * `content` with an `include` line for each path after its last `include`,
 * or at its end: how a file a write routes to joins the include closure
 * (w23-routine/062). The ledger service's `addIncludes` is the bulk route's twin.
 * `onInsert` learns where the lines went (w31-routine/116).
 */
export function addIncludeLines(
  content: string,
  paths: readonly string[],
  field = "path",
  onInsert?: (insertion: LineEdit) => void,
): string {
  if (paths.length === 0) return content;
  for (const path of paths) assertLiteralIncludePath(path, field);
  const block = paths.map((path) =>
    formatIncludeLine(
      { prefix: "include ", target: path, quote: '"', suffix: "" },
      path,
    ),
  );
  const scanned = scanIncludeLines(content);
  const last = scanned.findLastIndex((entry) => entry.include !== null);
  if (last >= 0) {
    const lines = scanned.map((entry) => entry.line);
    lines.splice(last + 1, 0, ...block);
    onInsert?.({ at: last + 1, lines: block.length });
    return lines.join("\n");
  }
  const body = content.replace(/\n+$/, "");
  onInsert?.({
    at: body ? body.split("\n").length : 0,
    lines: block.length,
  });
  return `${body}${body ? "\n" : ""}${block.join("\n")}\n`;
}

/** A URL target names nothing in the repository and is never resolved. */
export function isUrlTarget(target: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(target);
}

/** The repo-relative path (or pattern) `target` names from `includingPath`. */
export function resolveIncludeTarget(
  includingPath: string,
  target: string,
): string {
  const joined = target.startsWith("/")
    ? target
    : posix.join(posix.dirname(includingPath), target);
  return posix.normalize(joined).replace(/^\/+/, "");
}

/**
 * The target that names `path` from `includingPath`, in the style of the
 * target it replaces: root-anchored stays root-anchored, and `./` is kept.
 */
export function includeTargetFor(
  includingPath: string,
  path: string,
  previous: string,
): string {
  if (previous.startsWith("/")) return `/${path}`;
  const relative = posix.relative(posix.dirname(includingPath), path);
  return previous.startsWith("./") && !relative.startsWith("../")
    ? `./${relative}`
    : relative;
}

export function isGlobPattern(target: string): boolean {
  return /[*?[]/.test(target);
}

/**
 * Refuse a file path containing a Beancount `include` glob metacharacter
 * (`*`, `?`, or `[`) when writing a literal `include` line for it (w31-routine/093).
 * Both Python `glob.glob` and `rustledger` expand `[...]` as a character class,
 * and {@link isGlobPattern} treats it as a non-rewritable glob. Non-included
 * files (e.g. attachments like `receipt[1].pdf`) never call this guard.
 */
export function assertLiteralIncludePath(path: string, field = "path"): void {
  if (isGlobPattern(path)) {
    throw new BadUserInputError(
      `${field} ${JSON.stringify(path)} contains a Beancount include glob metacharacter (*, ?, or [) and cannot be targeted literally in an include line`,
      field,
      "Choose a path without *, ?, or [ when writing an include line for it.",
    );
  }
}

type SegmentToken =
  | { kind: "star" }
  | { kind: "any" }
  | { kind: "char"; char: string }
  | { kind: "class"; test: (char: string) => boolean };

function segmentTokens(pattern: string): SegmentToken[] {
  const tokens: SegmentToken[] = [];
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i]!;
    if (char === "*") {
      if (tokens.at(-1)?.kind !== "star") tokens.push({ kind: "star" });
      continue;
    }
    if (char === "?") {
      tokens.push({ kind: "any" });
      continue;
    }
    if (char === "[") {
      // fnmatch: `[!…]` negates, and a `]` right after the opening is literal.
      let end = i + 1;
      if (pattern[end] === "!") end += 1;
      if (pattern[end] === "]") end += 1;
      while (end < pattern.length && pattern[end] !== "]") end += 1;
      if (end < pattern.length) {
        const body = pattern.slice(i + 1, end);
        const negate = body.startsWith("!");
        const set = negate ? body.slice(1) : body;
        const ranges: [string, string][] = [];
        for (let j = 0; j < set.length; j += 1) {
          if (set[j + 1] === "-" && j + 2 < set.length) {
            ranges.push([set[j]!, set[j + 2]!]);
            j += 2;
          } else ranges.push([set[j]!, set[j]!]);
        }
        tokens.push({
          kind: "class",
          test: (c) =>
            ranges.some(([low, high]) => c >= low && c <= high) !== negate,
        });
        i = end;
        continue;
      }
    }
    tokens.push({ kind: "char", char });
  }
  return tokens;
}

/** One path segment against one pattern segment, as an NFA: no backtracking. */
function segmentMatches(pattern: string, name: string): boolean {
  // Python's glob skips hidden names unless the pattern names the dot.
  if (name.startsWith(".") && !pattern.startsWith(".")) return false;
  const tokens = segmentTokens(pattern);
  const close = (states: Set<number>) => {
    for (const state of states)
      if (tokens[state]?.kind === "star") states.add(state + 1);
    return states;
  };
  let states = close(new Set([0]));
  for (const char of name) {
    const next = new Set<number>();
    for (const state of states) {
      const token = tokens[state];
      if (!token) continue;
      if (token.kind === "star") next.add(state);
      else if (
        token.kind === "any" ||
        (token.kind === "char" && token.char === char) ||
        (token.kind === "class" && token.test(char))
      )
        next.add(state + 1);
    }
    states = close(next);
  }
  return states.has(tokens.length);
}

/**
 * Whether repo path `path` is one of the files glob `pattern` includes, under
 * Python's `glob.glob(pattern, recursive=True)`: `**` spans any number of
 * non-hidden directories, everything else matches within one segment.
 */
export function globMatches(pattern: string, path: string): boolean {
  const patterns = pattern.split("/");
  const names = path.split("/");
  const memo = new Map<number, boolean>();
  const match = (p: number, n: number): boolean => {
    const key = p * (names.length + 1) + n;
    const known = memo.get(key);
    if (known !== undefined) return known;
    let result: boolean;
    if (p === patterns.length) result = n === names.length;
    else if (patterns[p] === "**")
      result =
        match(p + 1, n) ||
        (n < names.length && !names[n]!.startsWith(".") && match(p, n + 1));
    else
      result =
        n < names.length &&
        segmentMatches(patterns[p]!, names[n]!) &&
        match(p + 1, n + 1);
    memo.set(key, result);
    return result;
  };
  return match(0, 0);
}
