import type { BeancountError, FileMap } from "@rustledger/wasm";
import {
  includeClosure,
  IncludeWalk,
  isGlob,
  isUrlIncludeTarget,
  scanIncludeMatches,
} from "./file-map-loader";

/**
 * The key a glob include's list file has: at the repository root, so its
 * includes are repository paths, and holding a NUL, which no path does.
 */
const GLOB_LIST_KEY = "\0include-glob-";
/** Written before a glob that reaches no file, so the engine's finds none. */
const NO_MATCH = "\0";
/** Any character a glob pattern holds (`*`, `?`, `[`). */
const GLOB_CHAR_RE = /[*?[]/u;

/** `text` with each glob character in a class of its own, so it is literal. */
function escapeGlob(text: string): string {
  return text.replace(/[[*?]/gu, "[$&]");
}

/**
 * `path` as an include target the engine reads as that one file: literal,
 * then escaped as a Beancount string.
 */
export function literalTarget(path: string): string {
  return escapeGlob(path).replace(/[\\"]/gu, "\\$&");
}

const listings = new WeakMap<FileMap, Map<string, FileMap>>();

/**
 * `files` with each glob `include` of a file the entry point loads naming the
 * files Beancount loads for it (w31-routine/247). Beancount expands an include with
 * Python's `glob.glob(pattern, recursive=True)`: `*`, `?` and `[…]` match
 * within one path part, and only a `**` that is a whole part spans folders.
 * rustledger 0.24 expands it itself, and its `*` and `?` match `/` too:
 * `include "txns/*.bean"` loaded `txns/2025/q1/b.bean` into every balance,
 * and read `Duplicate filename parsed` where `txns/archive/` has an include
 * of its own. It refused a `**` inside a part (`txns/**.bean`) and loaded
 * none of the files.
 *
 * So the engine is handed each such include as an include of a list file that
 * names each file the service's glob ({@link IncludeWalk}) reaches, sorted,
 * as the engine ordered a glob's: it loads what `collectSourceFiles` lists. A
 * glob that reaches nothing is handed over written literal behind a NUL,
 * which no path holds, so the engine still reports that it matches nothing,
 * and never refuses its `**`; {@link withGlobIncludesRead} reads its words
 * back. Only the target changes, so no line moves.
 *
 * Uses {@link scanIncludeMatches} so multiline strings, skipped lines,
 * comments, and refused statements are never rewritten (w31-routine/560);
 * `parseableFiles` runs this after declaration recovery and refused-statement
 * blanking so recovered glob includes are normalized to column-0 includes
 * before expansion.
 */
export function withGlobIncludesListed(
  files: FileMap,
  entryPoint: string,
): FileMap {
  if (
    !Object.values(files).some(
      (text) => text.includes("include") && GLOB_CHAR_RE.test(text),
    )
  ) {
    return files;
  }
  // `parseableFiles` hands one ledger's files over several times a parse.
  const known = listings.get(files)?.get(entryPoint);
  if (known !== undefined) return known;
  const { sources, engineGlobbed } = includeClosure(files, entryPoint);
  const walk = new IncludeWalk(files, entryPoint, engineGlobbed);
  let listed: FileMap | undefined;
  let lists = 0;
  for (const file of sources) {
    const text = files[file]!;
    if (!text.includes("include") || !GLOB_CHAR_RE.test(text)) continue;
    let rewritten = "";
    let cursor = 0;
    for (const match of scanIncludeMatches(text)) {
      if (match.rawSpan === undefined) continue;
      if (isUrlIncludeTarget(match.target)) continue;
      if (!isGlob(walk.resolve(file, match.target))) continue;
      const [rawStart, rawEnd] = match.rawSpan;
      listed ??= Object.assign(Object.create(null), files) as FileMap;
      const matched = walk.matches(file, match.target);
      let replacement: string;
      if (matched.length === 0) {
        replacement = `${NO_MATCH}${literalTarget(match.target)}`;
      } else {
        const key = `${GLOB_LIST_KEY}${lists}`;
        lists += 1;
        listed[key] = matched
          .map((path) => `include "${literalTarget(path)}"\n`)
          .join("");
        replacement = `/${key}`;
      }
      rewritten += text.slice(cursor, rawStart) + replacement;
      cursor = rawEnd;
    }
    if (cursor > 0) {
      listed![file] = rewritten + text.slice(cursor);
    }
  }
  const result = listed ?? files;
  const byEntryPoint = listings.get(files) ?? new Map<string, FileMap>();
  byEntryPoint.set(entryPoint, result);
  listings.set(files, byEntryPoint);
  return result;
}

const UNMATCHED_RE = /^include pattern "\0(.*)" does not match any files$/su;
/**
 * The engine's words for a target with no glob character of its own, a pattern
 * only for the name of its folder (`include "x.bean"` in `books [1]/a.bean`).
 */
const UNREAD_RE =
  /^failed to read file [^\0]*\0(.*): file not found in virtual filesystem: [^\0]*\0\1$/su;
const LIST_HOP_RE = / -> \0include-glob-\d+/gu;

/** The place of an error in a list file, which is no file of the ledger. */
const NOWHERE = {
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
} as const;

/**
 * The engine's `errors` for {@link withGlobIncludesListed}'s files as it
 * reports the files written: a glob that reaches nothing names its pattern as
 * written, and an include cycle leaves out the list files it went through. One
 * the engine places in a list file, where a glob closes the cycle, comes back
 * with no place; `locateIncludeAndPluginErrors` puts it on the glob's include
 * (w23-routine/534).
 */
export function withGlobIncludesRead(
  errors: BeancountError[],
): BeancountError[] {
  const namesList = ({ file, message }: BeancountError) =>
    message.includes("\0") || file?.startsWith(GLOB_LIST_KEY) === true;
  if (!errors.some(namesList)) return errors;
  return errors.map((error) =>
    namesList(error)
      ? {
          ...error,
          ...(error.file?.startsWith(GLOB_LIST_KEY) && NOWHERE),
          message: error.message
            .replace(
              UNMATCHED_RE,
              (_, pattern: string) =>
                `include pattern "${pattern.replace(/\[(.)\]/gsu, "$1")}" does not match any files`,
            )
            .replace(
              UNREAD_RE,
              (_, target: string) =>
                `include pattern "${target}" does not match any files`,
            )
            .replace(LIST_HOP_RE, ""),
        }
      : error,
  );
}
