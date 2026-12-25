import type { BeancountError } from "@rustledger/wasm";
import { config } from "@/config";
import { parseManagedPriceUrl } from "@/foundation/managed-prices/managed-price-policy";
import { assertPortableRepoPath } from "@/shared/safe-repo-path";
import {
  globToRegExp,
  GlobWorkBudget,
  includeGlobMatches,
  IncludeWalk,
  isGlob,
  isUrlIncludeTarget,
  resolveIncludeTarget,
  scanIncludeMatches,
} from "./file-map-loader";
import { loadedFiles } from "./source-slice";
import { decodeStringLiteral, scanDirectives } from "./plugins/collect-plugins";
import { withStockLines } from "./stock-lines";

const ENGINE_READ_FAILURE = "failed to read file ";

/** One `include`, where it is, and the path or pattern it resolves to. */
interface Include {
  file: string;
  line: number;
  target: string;
  /** The target as its line writes it, escapes intact. */
  written: string;
  resolved: string;
}

/** The includes of the files the entry point loads, in load order. */
function includesOf(
  files: Readonly<Record<string, string>>,
  loaded: readonly string[],
  walk?: IncludeWalk,
): Include[] {
  return loaded.flatMap((file) =>
    scanIncludeMatches(files[file]!).map(({ target, written, line }) => ({
      file,
      line,
      target,
      written,
      resolved:
        walk?.resolve(file, target) ?? resolveIncludeTarget(file, target),
    })),
  );
}

/** A `\` escape in a written target, but `\"` and `\/`, which hide nothing. */
const ESCAPE_RE = /\\([^"/])/gsu;
/** What Beancount reads for an escape that is not the character itself. */
const CONTROL_ESCAPES: Readonly<Record<string, string>> = {
  n: "a line break",
  t: "a tab",
  r: "a carriage return",
  b: "a backspace",
  f: "a form feed",
};

/** The distinct characters {@link ESCAPE_RE} finds escaped in `written`. */
const escapedIn = (written: string): string[] => [
  ...new Set(Array.from(written.matchAll(ESCAPE_RE), (match) => match[1]!)),
];

/**
 * The target as a message quotes it: as its line writes it when it holds a
 * `\`. Beancount's own reading of `books\2026.bean`, `books2026.bean`, is no
 * text the user wrote.
 */
const quoted = ({ target, written }: Include): string =>
  escapedIn(written).length > 0 ? written : target;

/** `written` with a `/` for each `\` its writer meant as one. */
const withSlashes = (written: string): string =>
  written.replace(ESCAPE_RE, (_, escaped: string) =>
    escaped === "\\" ? "/" : `/${escaped}`,
  );

/**
 * Why a single `\` in an include names no folder, in `bea`'s words
 * (`backslash_reading`, w1/589).
 */
function backslashReading(misread: readonly string[]): string {
  const read = misread.map(
    (char, index) =>
      `"\\${char}"${index === 0 ? " in it" : ""} as ${CONTROL_ESCAPES[char] ?? `"${char}"`}`,
  );
  const last = read.pop();
  const list = read.length === 0 ? last : `${read.join(", ")} and ${last}`;
  return `"\\" is a folder separator only on Windows, and Beancount reads ${list}`;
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

/** What the hints are worked out from, each part read when a hint needs it. */
interface HintLedger {
  /** The repository's files at a path, or that a pattern matches. */
  filesAt: (path: string) => string[];
  isLoaded: (path: string) => boolean;
  /**
   * The new file that would satisfy an include of `target`, `path` from the
   * ledger's root, as a hint asks for it; null when none can. A `pattern` is
   * tried on one path of its shape, each wildcard standing for one character;
   * one only for the name of its own folder (`books [1]`) never matches there.
   */
  newFile: (target: string, path: string, pattern: boolean) => string | null;
  /**
   * The glob for the files of the folder at `path`, written as the folder is in
   * `written`, or null when `path` names no folder. A folder of `.beancount`
   * files gets a glob that matches them.
   */
  folderGlob: (written: string, path: string) => string | null;
}

function hintLedger(
  files: Readonly<Record<string, string>>,
  loaded: readonly string[],
  repoPaths: readonly string[] = Object.keys(files),
): HintLedger {
  const canCreate = newFileCheck(files);
  const budget = new GlobWorkBudget();
  let known: Set<string> | undefined;
  let read: Set<string> | undefined;
  return {
    filesAt: (path) => {
      if (!isGlob(path)) {
        known ??= new Set(repoPaths);
        return known.has(path) ? [path] : [];
      }
      try {
        return includeGlobMatches(path, repoPaths, budget);
      } catch {
        return []; // Past the budget: a hint is no reason to refuse the ledger.
      }
    },
    isLoaded: (path) => (read ??= new Set(loaded)).has(path),
    newFile: (target, path, pattern) => {
      if (pattern) {
        const example = path.replace(/\[[^\]]+\]|[*?]/gu, "0");
        return isGlob(target) &&
          globToRegExp(path) !== null &&
          canCreate(example)
          ? `add a file matching "${path}"`
          : null;
      }
      return !/[/\\]$/u.test(target) && canCreate(path)
        ? `create "${path}"`
        : null;
    },
    folderGlob: (written, path) => {
      const inFolder = Object.keys(files).filter((file) =>
        file.startsWith(`${path}/`),
      );
      if (inFolder.length === 0) return null;
      const extension =
        inFolder.some((file) => file.endsWith(".beancount")) &&
        !inFolder.some((file) => file.endsWith(".bean"))
          ? "beancount"
          : "bean";
      return `${written.replace(/\/+$/u, "")}/*.${extension}`;
    },
  };
}

/**
 * The hint for an include with a single `\`, or null for any other
 * (w23-routine/533). It is an escape, not a folder separator: Beancount reads
 * `"txns\2026.bean"` as `txns2026.bean`. So the hint gives the line that names
 * the file on every system, with a `/`. A `\\` is read as a `/`
 * ({@link resolveIncludeTarget}), so there only the file is missing.
 */
function misreadHint(
  { file, written }: Include,
  ledger: HintLedger,
): string | null {
  const misread = escapedIn(written).filter((char) => char !== "\\");
  if (misread.length === 0) return null;
  const reading = backslashReading(misread);
  let line = withSlashes(written);
  let path = resolveIncludeTarget(file, decodeStringLiteral(line));
  let reached = ledger.filesAt(path);
  const glob = reached.length === 0 ? ledger.folderGlob(line, path) : null;
  if (glob !== null) {
    line = glob;
    path = resolveIncludeTarget(file, decodeStringLiteral(glob));
    reached = ledger.filesAt(path);
  }
  const again = reached.find(ledger.isLoaded);
  if (again !== undefined) {
    return `${reading}. The ledger already loads "${again}": correct or remove the include line.`;
  }
  const write = `${reading}. Write include "${line}" in its place`;
  if (reached.length > 0) return `${write}, or remove the include line.`;
  const add = ledger.newFile(line, path, isGlob(path));
  return add === null
    ? `${reading}. ${CORRECT_INCLUDE}`
    : `${write} and ${add}, or remove the include line.`;
}

/** The hint for an include whose file is missing, or a `pattern` no file matches. */
function missingHint(
  { target, resolved }: Include,
  ledger: HintLedger,
  pattern: boolean,
): string {
  const add = ledger.newFile(target, resolved, pattern);
  return add === null
    ? CORRECT_INCLUDE
    : `${add[0]!.toUpperCase()}${add.slice(1)}, or remove the include line.`;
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
  include: Include,
  ledger: HintLedger,
): { message: string; hint: string } {
  const message = `Included file not found: ${quoted(include)}`;
  const misread = misreadHint(include, ledger);
  if (misread !== null) return { message, hint: misread };
  const glob = ledger.folderGlob(
    withSlashes(include.written),
    include.resolved,
  );
  if (glob === null)
    return { message, hint: missingHint(include, ledger, false) };
  return {
    message: `include "${quoted(include)}" names a folder; include its files with a glob such as "${glob}"`,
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
  repoPaths?: readonly string[],
): BeancountError[] {
  const loaded = loadedFiles(files, entryPoint);
  const includes = new Map<string, Include[]>();
  for (const include of includesOf(files, loaded)) {
    includes.set(include.resolved, [
      ...(includes.get(include.resolved) ?? []),
      include,
    ]);
  }
  if (includes.size === 0) return errors;

  const ledger = hintLedger(files, loaded, repoPaths);
  const reported = new Map<string, number>();
  return errors.map((error) => {
    if (error.code !== "LOAD" || !error.message.startsWith(ENGINE_READ_FAILURE))
      return error;
    const rest = error.message.slice(ENGINE_READ_FAILURE.length);
    for (const [engineKey, declared] of includes) {
      if (rest.startsWith(`${engineKey}: `)) {
        const count = reported.get(engineKey) ?? 0;
        reported.set(engineKey, count + 1);
        const include = declared[Math.min(count, declared.length - 1)]!;
        // A plain path is not in the repository: the engine's "file not
        // found in virtual filesystem: <resolved path>" named neither what
        // the user typed nor where (w21/189).
        const wording = isUrlIncludeTarget(include.target)
          ? { message: urlIncludeMessage(include.target, origins), hint: null }
          : repositoryIncludeMessage(include, ledger);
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

const GLOB_UNMATCHED = /^include pattern "(.*)" does not match any files$/su;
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
  repoPaths?: readonly string[],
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
  const loaded = loadedFiles(files, entryPoint);
  const walk = new IncludeWalk(files, entryPoint);
  const includes = includesOf(files, loaded, walk);
  const pluginLines = new Map<string, number>();
  const { plugins } = scanDirectives(files[entryPoint] ?? "");
  for (const { name, line } of plugins) {
    if (!pluginLines.has(name)) pluginLines.set(name, line);
  }
  const at = (place: { file: string; line: number } | undefined) =>
    place === undefined ? null : place;
  const ledger = hintLedger(files, loaded, repoPaths);
  const unmatched = new Map<string, typeof includes>();
  const nextUnmatched = (pattern: string) => {
    const left =
      unmatched.get(pattern) ??
      includes.filter(
        ({ file, target }) =>
          target === pattern && walk.matches(file, target).length === 0,
      );
    unmatched.set(pattern, left.length > 1 ? left.slice(1) : left);
    return left[0];
  };
  const globBudget = new GlobWorkBudget();
  const reaches = (include: (typeof includes)[number], path: string) =>
    include.resolved === path ||
    (!isUrlIncludeTarget(include.target) &&
      isGlob(include.resolved) &&
      walk.matches(include.file, include.target, [path], globBudget).length >
        0);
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
    let { message } = error;
    let hint: string | null = null;
    const glob = GLOB_UNMATCHED.exec(error.message);
    const duplicate = DUPLICATE_INCLUDE.exec(error.message);
    const plugin =
      PYTHON_PLUGIN.exec(error.message) ?? PLUGIN_NOT_FOUND.exec(error.message);
    if (glob) {
      const include = nextUnmatched(glob[1]!);
      place = at(include);
      if (include !== undefined && error.code === "LOAD") {
        message = `include pattern "${quoted(include)}" does not match any files`;
        hint =
          misreadHint(include, ledger) ?? missingHint(include, ledger, true);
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
      message,
      file: place.file,
      line: place.line,
      column: 1,
      hint: error.hint ?? hint,
    };
  });
}
