import { ConflictError, DomainError, ErrorCategory } from "@/shared/errors";

/** Characters that draw nothing: a name holding one looks like one without. */
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/gu;

/**
 * A repository path as every checkout sees it: one letter case, composed
 * Unicode, no invisible characters. Two paths with one key are one file on
 * macOS and Windows, which keep only one of them.
 */
export function portablePathKey(path: string): string {
  return path.normalize("NFC").replace(INVISIBLE, "").toLowerCase();
}

type DirectoryEntry = { path: string; type?: "file" | "dir" };

/**
 * `source`'s index, built on first use and kept as long as `source` is: a
 * batch checks each of its paths against the same listing.
 */
function indexed<S extends object, I>(
  indexes: WeakMap<S, I>,
  source: S,
  build: (source: S) => I,
): I {
  let index = indexes.get(source);
  if (index === undefined) {
    index = build(source);
    indexes.set(source, index);
  }
  return index;
}

/** A folder's entries by {@link portablePathKey}, in the folder's order. */
type EntriesByKey = ReadonlyMap<string, readonly DirectoryEntry[]>;

const entriesByKey = new WeakMap<readonly DirectoryEntry[], EntriesByKey>();

function groupByKey(entries: readonly DirectoryEntry[]): EntriesByKey {
  const groups = new Map<string, DirectoryEntry[]>();
  for (const entry of entries) {
    const key = portablePathKey(entry.path);
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  return groups;
}

/**
 * Refuses a new file whose path differs from one the repository has only by
 * letter case, Unicode form or an invisible character, its folders included:
 * "Main.bean" beside main.bean was created, and a clone on macOS or Windows
 * kept only one of the pair (w21/770). `list` reads a folder of the
 * repository, the root for `undefined`; an array it returns again is indexed
 * once, so it must not change in between. A folder that does not exist yet has
 * nothing to collide with.
 */
export async function assertNoPortableTwin(
  path: string,
  list: (dir: string | undefined) => Promise<readonly DirectoryEntry[]>,
): Promise<void> {
  const segments = path.split("/");
  // No rule of the key reaches across a "/", so a folder's key is the start of
  // the whole path's.
  const keys = portablePathKey(path).split("/");
  let dir: string | undefined;
  for (let depth = 1; depth <= segments.length; depth += 1) {
    const wanted = segments.slice(0, depth).join("/");
    let entries: readonly DirectoryEntry[];
    try {
      entries = await list(dir);
    } catch (error) {
      if (
        error instanceof DomainError &&
        error.category === ErrorCategory.NOT_FOUND
      ) {
        return;
      }
      throw error;
    }
    const sameKey =
      indexed(entriesByKey, entries, groupByKey).get(
        keys.slice(0, depth).join("/"),
      ) ?? [];
    const twin = sameKey.find((entry) => entry.path !== wanted);
    if (twin) {
      throw new ConflictError(
        "File",
        `${path} already exists as ${twin.path}`,
        {
          hint: "macOS and Windows keep one of two names that differ only by letter case, accents or an invisible character. Choose another name, or edit the existing file.",
        },
      );
    }
    const existing = sameKey[0];
    if (!existing) return;
    // Git holds a path as a file or a folder, never both: the host refuses
    // the commit (or a batch keeps only one), so say so before it is made.
    if (depth < segments.length && existing.type === "file") {
      throw new ConflictError(
        "File",
        `${path} cannot be created: ${wanted} is a file, not a folder`,
        { hint: "Choose another path, or delete the file first." },
      );
    }
    if (depth === segments.length && existing.type === "dir") {
      throw new ConflictError(
        "File",
        `${path} cannot be created: it is an existing folder`,
        { hint: "Choose another path, or delete the folder's files first." },
      );
    }
    dir = wanted;
  }
}

type DeletedPaths = {
  paths: ReadonlySet<string>;
  /** In code unit order, which puts a folder's files next to each other. */
  sorted: readonly string[];
  /** The length past which no parent of a new path is looked up. */
  longest: number;
};

const deletedPaths = new WeakMap<Iterable<string>, DeletedPaths>();

function indexDeleted(deleted: Iterable<string>): DeletedPaths {
  const paths = new Set(deleted);
  const sorted = [...paths].sort();
  const longest = sorted.reduce(
    (most, { length }) => Math.max(most, length),
    0,
  );
  return { paths, sorted, longest };
}

/** Whether `sorted` holds a path that starts with `prefix`. */
function holdsPrefix(sorted: readonly string[], prefix: string): boolean {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sorted[middle]! < prefix) low = middle + 1;
    else high = middle;
  }
  return sorted[low]?.startsWith(prefix) ?? false;
}

/**
 * Refuses a new path beneath a file the same commit deletes, or at a folder
 * that holds one, in the words of {@link assertNoPortableTwin}. A deleted name
 * is free for the twin checks, but the host checks every path a commit
 * creates against the tree the commit starts from, where that file still
 * stands, so it refused every such commit after its preview passed
 * (w31-routine/459). `deleted` is indexed once, so it must not change between
 * the paths of a batch.
 */
export function assertNotBlockedByDeleted(
  path: string,
  deleted: Iterable<string>,
  hint: string,
): void {
  const { paths, sorted, longest } = indexed(
    deletedPaths,
    deleted,
    indexDeleted,
  );
  for (
    let end = path.indexOf("/");
    end !== -1 && end <= longest;
    end = path.indexOf("/", end + 1)
  ) {
    const parent = path.slice(0, end);
    if (paths.has(parent)) {
      throw new ConflictError(
        "File",
        `${path} cannot be created: ${parent} is a file, not a folder`,
        { hint },
      );
    }
  }
  if (holdsPrefix(sorted, `${path}/`)) {
    throw new ConflictError(
      "File",
      `${path} cannot be created: it is an existing folder`,
      { hint },
    );
  }
}

/**
 * The `list` for {@link assertNoPortableTwin} over a tree already walked:
 * `files` is every file it keeps, so a folder is there while a file under it
 * is.
 */
export function listingOf(
  files: readonly string[],
): (dir: string | undefined) => Promise<DirectoryEntry[]> {
  const kept = new Set(files);
  return async (dir) => {
    const prefix = dir === undefined ? "" : `${dir}/`;
    const children = new Set<string>();
    for (const file of files) {
      if (!file.startsWith(prefix)) continue;
      children.add(prefix + file.slice(prefix.length).split("/")[0]);
    }
    return [...children].map((path) => ({
      path,
      type: kept.has(path) ? ("file" as const) : ("dir" as const),
    }));
  };
}

/**
 * Refuses a batch that creates two paths — or two parent folders — with one
 * portable key (w21/770, w31-routine/085).
 */
export function assertNoTwinsAmong(paths: readonly string[]): void {
  const seen = new Map<string, string>();
  for (const path of paths) {
    const segments = path.split("/");
    for (let depth = 1; depth <= segments.length; depth += 1) {
      const prefix = segments.slice(0, depth).join("/");
      const key = portablePathKey(prefix);
      const other = seen.get(key);
      if (other !== undefined && other !== prefix) {
        throw new ConflictError("File", `${path} already exists as ${other}`, {
          hint: "macOS and Windows keep one of two names that differ only by letter case, accents or an invisible character.",
        });
      }
      if (other === undefined) {
        seen.set(key, prefix);
      }
    }
  }
}

/**
 * Refuses a batch that creates a path and one beneath it (`a.bean` and
 * `a.bean/b.bean`): git holds one or the other, and the commit used to keep
 * whichever came last while reporting both as written.
 */
export function assertNoPrefixAmong(paths: readonly string[]): void {
  const keys = new Map(paths.map((path) => [portablePathKey(path), path]));
  for (const path of paths) {
    const segments = portablePathKey(path).split("/");
    for (let depth = 1; depth < segments.length; depth += 1) {
      const parent = keys.get(segments.slice(0, depth).join("/"));
      if (parent !== undefined) {
        throw new ConflictError(
          "File",
          `${path} cannot be created beside ${parent}: ${parent} would be both a file and a folder`,
          { hint: "Create only one of the two, or rename one of them." },
        );
      }
    }
  }
}
