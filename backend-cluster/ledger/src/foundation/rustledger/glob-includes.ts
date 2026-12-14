import type { BeancountError, FileMap } from "@rustledger/wasm";
import {
  collectSourceFiles,
  GlobWorkBudget,
  includeGlobMatches,
  isGlob,
  isUrlIncludeTarget,
  resolveIncludeTarget,
} from "./file-map-loader";
import { decodeStringLiteral } from "./plugins/collect-plugins";
import { withStockLines } from "./stock-lines";

/**
 * The key a glob include's list file has: at the repository root, so its
 * includes are repository paths, and holding a NUL, which no path does.
 */
const GLOB_LIST_KEY = "\0include-glob-";
/** Written before a glob that reaches no file, so the engine's finds none. */
const NO_MATCH = "\0";
/** An `include` line as `extractIncludeTargets` reads it, its target apart. */
const INCLUDE_TARGET_RE = withStockLines(
  /^([^\S\r\n]*include[^\S\r\n]*")((?:[^"\\\n]|\\[^\n])*)"/gmu,
);
/** An `include` whose target holds a glob character. */
const GLOB_INCLUDE_RE = withStockLines(
  /^[^\S\r\n]*include[^\S\r\n]*"(?:[^"\\\n]|\\[^\n])*[*?[]/mu,
);

/** `text` with each glob character in a class of its own, so it is literal. */
function escapeGlob(text: string): string {
  return text.replace(/[[*?]/gu, "[$&]");
}

/**
 * `path` as an include target the engine reads as that one file: literal,
 * then escaped as a Beancount string.
 */
function literalTarget(path: string): string {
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
 * names each file the service's glob ({@link globToRegExp}) reaches, sorted,
 * as the engine ordered a glob's: it loads what `collectSourceFiles` lists. A
 * glob that reaches nothing is handed over written literal behind a NUL,
 * which no path holds, so the engine still reports that it matches nothing,
 * and never refuses its `**`; {@link withGlobIncludesRead} reads its words
 * back. Only the target changes, so no line moves.
 */
export function withGlobIncludesListed(
  files: FileMap,
  entryPoint: string,
): FileMap {
  if (!Object.values(files).some((text) => GLOB_INCLUDE_RE.test(text))) {
    return files;
  }
  // `parseableFiles` hands one ledger's files over several times a parse.
  const known = listings.get(files)?.get(entryPoint);
  if (known !== undefined) return known;
  const paths = Object.keys(files);
  const budget = new GlobWorkBudget();
  const listed = Object.assign(Object.create(null), files) as FileMap;
  let lists = 0;
  for (const file of collectSourceFiles(files, entryPoint)) {
    listed[file] = files[file]!.replace(
      INCLUDE_TARGET_RE,
      (include, head: string, rawTarget: string) => {
        const target = decodeStringLiteral(rawTarget);
        if (isUrlIncludeTarget(target)) return include;
        const resolved = resolveIncludeTarget(file, target);
        if (!isGlob(resolved)) return include;
        const matched = includeGlobMatches(resolved, paths, budget);
        if (matched.length === 0) {
          return `${head}${NO_MATCH}${literalTarget(target)}"`;
        }
        const key = `${GLOB_LIST_KEY}${lists}`;
        lists += 1;
        listed[key] = matched
          .map((path) => `include "${literalTarget(path)}"\n`)
          .join("");
        return `${head}/${key}"`;
      },
    );
  }
  const byEntryPoint = listings.get(files) ?? new Map<string, FileMap>();
  byEntryPoint.set(entryPoint, listed);
  listings.set(files, byEntryPoint);
  return listed;
}

const UNMATCHED_RE = /^include pattern "\0(.*)" does not match any files$/su;
const LIST_HOP_RE = / -> \0include-glob-\d+/gu;

/**
 * The engine's `errors` for {@link withGlobIncludesListed}'s files as it
 * reports the files written: a glob that reaches nothing names its pattern as
 * written, and an include cycle leaves out the list files it went through.
 */
export function withGlobIncludesRead(
  errors: BeancountError[],
): BeancountError[] {
  if (!errors.some((error) => error.message.includes("\0"))) return errors;
  return errors.map((error) =>
    error.message.includes("\0")
      ? {
          ...error,
          message: error.message
            .replace(
              UNMATCHED_RE,
              (_, pattern: string) =>
                `include pattern "${pattern.replace(/\[(.)\]/gsu, "$1")}" does not match any files`,
            )
            .replace(LIST_HOP_RE, ""),
        }
      : error,
  );
}
