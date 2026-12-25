import type { BeancountError } from "@rustledger/wasm";
import { config } from "@/config";
import { parseManagedPriceUrl } from "@/foundation/managed-prices/managed-price-policy";
import { assertPortableRepoPath } from "@/shared/safe-repo-path";
import {
  extractIncludeDeclarations,
  globToRegExp,
  GlobWorkBudget,
  includeGlobMatches,
  isGlob,
  isUrlIncludeTarget,
  resolveIncludeTarget,
} from "./file-map-loader";
import { loadedFiles } from "./source-slice";
import { scanDirectives } from "./plugins/collect-plugins";
import { withStockLines } from "./stock-lines";

const ENGINE_READ_FAILURE = "failed to read file ";

/**
 * The path the engine looks an include up under, and names when it cannot
 * read it: {@link resolveIncludeTarget}'s, less any trailing `/`, which the
 * engine drops (`include "2026/"` is read, and reported, as `2026`). A
 * pattern keeps it: the engine reports a pattern as written. A key with the
 * slash never matched, so the engine's raw text went out with no file or
 * line (w31-routine/662).
 */
function engineIncludeKey(file: string, target: string): string {
  const resolved = resolveIncludeTarget(file, target);
  return isGlob(resolved) ? resolved : resolved.replace(/\/+$/u, "");
}

/** The hint for an include that no new file can satisfy. */
const CORRECT_INCLUDE = "Correct or remove the include line.";

/** A path as macOS and Windows compare it. */
const portableKey = (path: string): string =>
  path.normalize("NFC").toLowerCase();

/** `path` and each folder above it. */
function* withParents(path: string): Generator<string> {
  for (let end = path.length; end > 0; end = path.lastIndexOf("/", end - 1)) {
    yield path.slice(0, end);
  }
}

/**
 * Tells whether a missing file could be created at a path from the ledger's
 * root: inside the ledger, under a name the server takes, with no file where
 * it needs a folder and no name in its way that differs only by letter case
 * (w21/770).
 */
function newFileCheck(
  files: Readonly<Record<string, string>>,
): (path: string) => boolean {
  // Each folder's path, and null for a file, under its portable key.
  let taken: Map<string, string | null> | undefined;
  return (path) => {
    try {
      assertPortableRepoPath(path);
    } catch {
      return false;
    }
    if (taken === undefined) {
      taken = new Map();
      for (const file of Object.keys(files)) {
        for (const there of withParents(file)) {
          taken.set(portableKey(there), there === file ? null : there);
        }
      }
    }
    for (const needed of withParents(path)) {
      const there = taken.get(portableKey(needed));
      if (there !== undefined && there !== needed) return false;
    }
    return true;
  };
}

/**
 * The hint for a pattern no file matches, `pattern` being the one from the
 * ledger's root. Whether a file could match is tried on one path of its
 * shape, each wildcard standing for one character.
 */
function unmatchedPatternHint(
  pattern: string,
  canCreate: (path: string) => boolean,
): string {
  const example = pattern.replace(/\[[^\]]+\]|[*?]/gu, "0");
  return globToRegExp(pattern) !== null && canCreate(example)
    ? `Add a file matching "${pattern}", or remove the include line.`
    : CORRECT_INCLUDE;
}

/**
 * The message and hint for a repository include the engine could not read.
 * The message quotes the include as written; the hint names the file by its
 * path from the ledger's root, which is what a new file's name is, as an
 * include is read from the folder of its own file (w23-routine/531).
 *
 * A path naming a folder of the ledger is not a missing file: Beancount
 * includes no folder, so the message names the glob that would include the
 * folder's files (stock fails outright with `IsADirectoryError`).
 */
function repositoryIncludeMessage(
  { file, target }: { file: string; target: string },
  engineKey: string,
  files: Readonly<Record<string, string>>,
  canCreate: (path: string) => boolean,
): { message: string; hint: string } {
  const inFolder = Object.keys(files).filter((path) =>
    path.startsWith(`${engineKey}/`),
  );
  if (inFolder.length === 0) {
    const path = resolveIncludeTarget(file, target);
    return {
      message: `Included file not found: ${target}`,
      hint: canCreate(path)
        ? `Create "${path}", or remove the include line.`
        : CORRECT_INCLUDE,
    };
  }
  // A folder of `.beancount` files gets a glob that matches them.
  const extension =
    inFolder.some((path) => path.endsWith(".beancount")) &&
    !inFolder.some((path) => path.endsWith(".bean"))
      ? "beancount"
      : "bean";
  const glob = `${target.replace(/\/+$/u, "")}/*.${extension}`;
  return {
    message: `include "${target}" names a folder; include its files with a glob such as "${glob}"`,
    hint: `Write include "${glob}" in its place, or remove the include line.`,
  };
}

/**
 * The message for a URL include the engine could not find. An allowed managed
 * price URL is missing only when no validated revision exists yet (the loader
 * overlays every source that has one, ADR 015 section 10); the per-source
 * status carries the cause. Any other URL is not something the service will
 * ever fetch, and the message says why.
 */
function urlIncludeMessage(target: string, origins: readonly string[]): string {
  const decision = parseManagedPriceUrl(target, origins);
  if (decision.allowed) {
    return `include "${target}": managed price source is unavailable; no validated price feed could be fetched yet (see the ledger's managed price status)`;
  }
  return `include "${target}": not an allowed managed price source (${decision.detail}); include targets must be paths inside the ledger repository or an allowed managed price URL`;
}

/**
 * Name an include the way the user wrote it, and say where it is.
 *
 * rustledger resolves `include "https://host/p"` like any path: joined to the
 * including file's directory and normalized, so it reports
 * `failed to read file https:/host/p` with no file or line. That names a path
 * absent from the ledger. The engine's report is replaced with one that
 * quotes the target, points at the `include` line, and says whether the URL
 * is a managed price source that is currently unavailable or not an allowed
 * source at all. A missing plain path gets the same treatment: located at its
 * `include` line, reading "Included file not found: <as written>" (w21/189),
 * or, for a path naming a folder, the glob to write instead (w31-routine/662).
 *
 * Each include of a target gets an error of its own: the k-th the engine
 * reports for it goes to its k-th `include`, read only in the files the entry
 * point loads. Every one went to the first include in the repository, so a
 * second was never pointed to, and a file the ledger does not read could be
 * blamed (w21/772).
 */
export function reportUrlIncludes(
  errors: BeancountError[],
  files: Readonly<Record<string, string>>,
  entryPoint: string,
  origins: readonly string[] = config.managedPrices.origins,
): BeancountError[] {
  const urlIncludes = new Map<
    string,
    { file: string; line: number; target: string; url: boolean }[]
  >();
  for (const file of loadedFiles(files, entryPoint)) {
    for (const { target, line } of extractIncludeDeclarations(files[file]!)) {
      const engineKey = engineIncludeKey(file, target);
      urlIncludes.set(engineKey, [
        ...(urlIncludes.get(engineKey) ?? []),
        { file, line, target, url: isUrlIncludeTarget(target) },
      ]);
    }
  }
  if (urlIncludes.size === 0) return errors;

  const canCreate = newFileCheck(files);
  const reported = new Map<string, number>();
  return errors.map((error) => {
    if (error.code !== "LOAD" || !error.message.startsWith(ENGINE_READ_FAILURE))
      return error;
    const rest = error.message.slice(ENGINE_READ_FAILURE.length);
    for (const [engineKey, declared] of urlIncludes) {
      if (rest.startsWith(`${engineKey}: `)) {
        const count = reported.get(engineKey) ?? 0;
        reported.set(engineKey, count + 1);
        const include = declared[Math.min(count, declared.length - 1)]!;
        // A plain path is not in the repository: the engine's "file not
        // found in virtual filesystem: <resolved path>" named neither what
        // the user typed nor where (w21/189).
        const wording = include.url
          ? { message: urlIncludeMessage(include.target, origins), hint: null }
          : repositoryIncludeMessage(include, engineKey, files, canCreate);
        return {
          ...error,
          message: wording.message,
          hint: error.hint ?? wording.hint,
          file: include.file,
          line: include.line,
        };
      }
    }
    return error;
  });
}

const GLOB_UNMATCHED = withStockLines(
  /^include pattern "(.*)" does not match any files$/u,
);
/**
 * A file loaded again. The engine words a cycle with its include chain after
 * it, entry point first and the repeated file last (w31-routine/460).
 */
const DUPLICATE_INCLUDE = withStockLines(
  /^Duplicate filename parsed: "(.*?)"(?: \(include cycle: (.*)\))?$/u,
);
const PYTHON_PLUGIN = withStockLines(
  /^Python plugin "(.*)" requires the python-plugins feature$/u,
);
/** A bare plugin name the engine does not know (w1/208). */
const PLUGIN_NOT_FOUND = withStockLines(/^Plugin not found: "(.*)"$/u);

/**
 * Put the engine's other include and plugin errors on the line they are
 * about. A glob matching nothing, a file included twice and a Python plugin
 * the engine cannot run came with no file or line, so their Notifications row
 * could not be opened and the file's editor banner never listed them
 * (w21/773). An unmatched pattern goes to its `include`, a duplicate to the
 * second `include` of its file, read only in the files the entry point loads;
 * a plugin to its `plugin` line in the entry point, the one file Beancount
 * reads plugins from. Two folders' files can hold one pattern, so the k-th
 * error of a pattern goes to the k-th include of it that matches no file
 * (w23-routine/531).
 *
 * An include cycle goes to the include that closes it: in the chain's
 * second-to-last file, the one whose target, a glob too, reaches the repeated
 * file. A cycle back to the entry point, or of a file including itself, has
 * no second include of that file, so the duplicate rule left it unplaced
 * (w31-routine/460). The engine reports a cycle once per such include, in
 * order, so the k-th error of one chain goes to the k-th, as `bea` places
 * them (w1/273). Stock reports both kinds at `<load>:0`.
 */
export function locateIncludeAndPluginErrors(
  errors: BeancountError[],
  files: Readonly<Record<string, string>>,
  entryPoint: string,
): BeancountError[] {
  const located = (error: BeancountError) =>
    error.file !== null && error.file !== undefined;
  if (
    !errors.some(
      (error) =>
        !located(error) &&
        (GLOB_UNMATCHED.test(error.message) ||
          DUPLICATE_INCLUDE.test(error.message) ||
          PYTHON_PLUGIN.test(error.message) ||
          PLUGIN_NOT_FOUND.test(error.message)),
    )
  ) {
    return errors;
  }
  const includes = loadedFiles(files, entryPoint).flatMap((file) =>
    extractIncludeDeclarations(files[file]!).map((include) => ({
      file,
      line: include.line,
      target: include.target,
      resolved: engineIncludeKey(file, include.target),
    })),
  );
  const pluginLines = new Map<string, number>();
  const { plugins } = scanDirectives(files[entryPoint] ?? "");
  for (const { name, line } of plugins) {
    if (!pluginLines.has(name)) pluginLines.set(name, line);
  }
  const at = (place: { file: string; line: number } | undefined) =>
    place === undefined ? null : place;
  const canCreate = newFileCheck(files);
  const paths = Object.keys(files);
  const patternBudget = new GlobWorkBudget();
  const unmatched = new Map<string, typeof includes>();
  const nextUnmatched = (pattern: string) => {
    const left =
      unmatched.get(pattern) ??
      includes.filter(
        ({ target, resolved }) =>
          target === pattern &&
          includeGlobMatches(resolved, paths, patternBudget).length === 0,
      );
    unmatched.set(pattern, left.length > 1 ? left.slice(1) : left);
    return left[0];
  };
  const globBudget = new GlobWorkBudget();
  const reaches = (include: (typeof includes)[number], path: string) =>
    include.resolved === path ||
    (!isUrlIncludeTarget(include.target) &&
      isGlob(include.resolved) &&
      includeGlobMatches(include.resolved, [path], globBudget).length > 0);
  const cyclesSeen = new Map<string, number>();
  const closing = (repeated: string, chain: string, message: string) => {
    const tail = ` -> ${repeated}`;
    if (!chain.endsWith(tail)) return undefined;
    const head = chain.slice(0, -tail.length);
    const closers = includes.filter(
      (include) =>
        (head === include.file || head.endsWith(` -> ${include.file}`)) &&
        reaches(include, repeated),
    );
    // A path may hold " -> ": the longest file the chain ends with is its own.
    const file = closers.reduce(
      (longest, include) =>
        include.file.length > longest.length ? include.file : longest,
      "",
    );
    const inFile = closers.filter((include) => include.file === file);
    const seen = cyclesSeen.get(message) ?? 0;
    cyclesSeen.set(message, seen + 1);
    return inFile[Math.min(seen, inFile.length - 1)];
  };

  return errors.map((error) => {
    if (located(error)) return error;
    let place: { file: string; line: number } | null = null;
    let hint: string | null = null;
    const glob = GLOB_UNMATCHED.exec(error.message);
    const duplicate = DUPLICATE_INCLUDE.exec(error.message);
    const plugin =
      PYTHON_PLUGIN.exec(error.message) ?? PLUGIN_NOT_FOUND.exec(error.message);
    if (glob) {
      const include = nextUnmatched(glob[1]!);
      place = at(include);
      if (include !== undefined && error.code === "LOAD") {
        hint = unmatchedPatternHint(include.resolved, canCreate);
      }
    } else if (duplicate?.[2] !== undefined) {
      place = at(closing(duplicate[1]!, duplicate[2], error.message));
    } else if (duplicate) {
      place = at(
        includes.filter((include) => include.resolved === duplicate[1])[1],
      );
    } else if (plugin) {
      const line = pluginLines.get(plugin[1]!);
      place = line === undefined ? null : { file: entryPoint, line };
    }
    if (place === null) return error;
    return {
      ...error,
      file: place.file,
      line: place.line,
      column: 1,
      hint: error.hint ?? hint,
    };
  });
}
