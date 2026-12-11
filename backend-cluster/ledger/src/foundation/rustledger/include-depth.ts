import type { FileMap } from "@rustledger/wasm";
import { BadUserInputError } from "@/shared/errors";
import {
  extractIncludeDeclarations,
  GlobWorkBudget,
  includeGlobMatches,
  isGlob,
  isUrlIncludeTarget,
  resolveIncludeTarget,
} from "./file-map-loader";

/**
 * How many includes deep below its entry point a ledger's files may sit
 * (w31-routine/462).
 *
 * rustledger loads an include by recursing into the file it names, so each
 * level of a chain of includes holds a frame on its stack. 0.24.0 traps
 * (`RuntimeError: memory access out of bounds`) on a chain 1,671 deep in a
 * worker, where it runs here, and 1,525 deep on the main thread (`Maximum call
 * stack size exceeded`); 0.25.0 traps at 1,324 on either. The depth alone
 * decides it: the files' size, names, folders and directives do not move it.
 * Every read and check of the ledger then answered 500, and the instance had
 * to be replaced. Stock Beancount 3.2.3 has no limit: it loads a chain 4,096
 * deep, as many files as the service reads.
 *
 * The service hands the engine each glob include as an include of a list file
 * that names the files it reaches (`glob-includes.ts`), one level more, so a
 * ledger the limit admits is handed over at most twice as deep, and that stays
 * under every trap above.
 */
export const MAX_INCLUDE_DEPTH = 500;

/** One include a file declares, with the files of the map it reaches. */
interface Reach {
  target: string;
  line: number;
  paths: string[];
}

/** A file the walk is in, and the next of its includes' files to enter. */
interface Frame {
  path: string;
  reaches: Reach[];
  include: number;
  file: number;
}

/**
 * The files of `files` each include of `path` reaches, in the order the
 * engine loads them: a glob's matches sorted, as the list file names them.
 * A URL, and a target the map lacks, reach none.
 */
function reachesOf(
  files: FileMap,
  path: string,
  paths: readonly string[],
  budget: GlobWorkBudget,
): Reach[] {
  const text = files[path] ?? "";
  // Every declaration holds the word; most files of a large ledger do not.
  if (!text.includes("include")) return [];
  return extractIncludeDeclarations(text).map(({ target, line }) => {
    if (isUrlIncludeTarget(target)) return { target, line, paths: [] };
    const resolved = resolveIncludeTarget(path, target);
    if (isGlob(resolved)) {
      return {
        target,
        line,
        paths: includeGlobMatches(resolved, paths, budget),
      };
    }
    return {
      target,
      line,
      paths: Object.hasOwn(files, resolved) ? [resolved] : [],
    };
  });
}

const refusals = new WeakMap<FileMap, Map<string, string | null>>();

/** A count as the refusal writes it, with thousands separators. */
const count = (value: number) => value.toLocaleString("en-US");

/**
 * Why the engine may not load `files` from `entryPoint`: the include that
 * opens a file more than {@link MAX_INCLUDE_DEPTH} includes below it, named
 * with its file and line; `undefined` when every file is within the limit.
 *
 * It walks the includes as the engine loads them: depth first, each file's
 * includes in the order it writes them, and a file once, where the walk first
 * reaches it. A file reached again (a cycle, or a second include of it)
 * is not entered again, so the depth that counts is that of the first path,
 * not the shortest. The walk is a loop, so its own stack does not grow with
 * the depth.
 */
export function includeDepthRefusal(
  files: FileMap,
  entryPoint: string,
): string | undefined {
  const known = refusals.get(files)?.get(entryPoint);
  if (known !== undefined) return known ?? undefined;
  const refusal = walk(files, entryPoint);
  const byEntryPoint = refusals.get(files) ?? new Map<string, string | null>();
  byEntryPoint.set(entryPoint, refusal ?? null);
  refusals.set(files, byEntryPoint);
  return refusal;
}

function walk(files: FileMap, entryPoint: string): string | undefined {
  const paths = Object.keys(files);
  // A file past the limit has the entry point and a file at every level above
  // it: a map of fewer files cannot hold one, so most ledgers are not walked.
  if (paths.length <= MAX_INCLUDE_DEPTH + 1) return undefined;
  if (!Object.hasOwn(files, entryPoint)) return undefined;
  const budget = new GlobWorkBudget();
  const entered = new Set([entryPoint]);
  const frameOf = (path: string): Frame => ({
    path,
    reaches: reachesOf(files, path, paths, budget),
    include: 0,
    file: 0,
  });
  const stack = [frameOf(entryPoint)];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    const reach = frame.reaches[frame.include];
    if (reach === undefined) {
      stack.pop();
      continue;
    }
    const path = reach.paths[frame.file];
    if (path === undefined) {
      frame.include += 1;
      frame.file = 0;
      continue;
    }
    frame.file += 1;
    if (entered.has(path)) continue;
    entered.add(path);
    // The file's depth is the number of files above it on the stack.
    if (stack.length > MAX_INCLUDE_DEPTH) {
      return (
        `Includes nest too deep: include "${reach.target}" at ${frame.path}:${reach.line} ` +
        `opens ${path} ${count(stack.length)} levels below ${entryPoint}, ` +
        `past the limit of ${count(MAX_INCLUDE_DEPTH)}. ` +
        `Include the deeper files from a file nearer ${entryPoint}.`
      );
    }
    stack.push(frameOf(path));
  }
  return undefined;
}

/**
 * Refuse, before the engine reads them, `files` whose includes nest past
 * {@link MAX_INCLUDE_DEPTH} below `entryPoint` ({@link includeDepthRefusal}):
 * a 400 the caller can act on, where the engine's trap was a 500.
 */
export function assertIncludeDepth(files: FileMap, entryPoint: string): void {
  const refusal = includeDepthRefusal(files, entryPoint);
  if (refusal !== undefined) throw new BadUserInputError(refusal);
}
