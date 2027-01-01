import { isUtf8 } from "buffer";
import { LedgerMovedError } from "@/foundation/fava";
import { ConflictError, OperationNotAllowedError } from "@/shared/errors";

/**
 * Reverting one commit as a single new commit (w23-routine/m42).
 *
 * The write goes through the ledger service's `change-files` like every other
 * file write, so it lands on the default branch with one atomic commit and
 * needs no side branch (the main-only branch policy refuses one, `w23-routine/m17`).
 * The plan is the inverse of what the commit did to each file it touched:
 * an added file is deleted, a removed file is created again from the parent,
 * a modified file is set back to its parent's contents. It is refused when a
 * later commit has touched any of those files, so a revert never silently
 * discards newer work; the check is per file, the blob sha at the commit
 * against the sha now.
 */

/**
 * The most a revert restores in one commit, in bytes over every file it
 * creates or updates. The ledger service checks at most this much projected
 * text in one request, and sizes its request body to carry exactly that
 * (`MAX_PROJECTED_BYTES`, `JSON_BODY_LIMIT_BYTES`): past it a preview cannot
 * check the files and the commit can be refused as too large (w31-routine/464).
 */
export const REVERT_MAX_RESTORED_BYTES = 5_000_000;

/**
 * A file as the git host holds it at one revision: its blob sha, its size in
 * bytes and its base64 content. `content` is null for a file the revert did
 * not read, one past `REVERT_MAX_RESTORED_BYTES`: Gitea leaves a file past its
 * inline limit (10 MiB by default) out of a contents answer, and the revert
 * could not write it back in any case (w31-routine/464).
 */
export type GitBlob = {
  sha: string;
  size: number;
  content: string | null;
} | null;

export type CommitFile = {
  path: string;
  /** What the commit did to the file. */
  status: "added" | "modified" | "removed";
};

export type RevertOperation =
  | { operation: "create"; path: string; content: string }
  | { operation: "update"; path: string; content: string; sha: string }
  | { operation: "delete"; path: string; sha: string };

export type RevertPlan = {
  operations: RevertOperation[];
  /** One sentence per file the revert cannot restore without losing newer work. */
  conflicts: string[];
  /**
   * The files that make the revert restore more than it writes, largest first
   * and as many as alone pass `REVERT_MAX_RESTORED_BYTES`; empty when it fits.
   * A file it did not read is always one: the plan never writes it.
   */
  tooLarge: { path: string; size: number }[];
};

/** `status` as git hosts spell it, narrowed to what a revert distinguishes. */
export function revertedStatus(
  status: string | undefined,
): CommitFile["status"] {
  if (status === "added") return "added";
  if (status === "removed" || status === "deleted") return "removed";
  return "modified";
}

/**
 * The operations that undo `files`, given each file at the commit, at the
 * commit's parent and now; or the files that stand in the way.
 */
export function planRevert(
  files: readonly CommitFile[],
  blobs: Readonly<
    Record<
      string,
      {
        atCommit: GitBlob;
        atParent: GitBlob;
        /** Where the file stands now: only its sha is compared. */
        current: { sha: string } | null;
      }
    >
  >,
): RevertPlan {
  const operations: RevertOperation[] = [];
  const conflicts: string[] = [];
  const restored: { path: string; size: number; read: boolean }[] = [];
  /** Write `from`'s bytes at `path`: an update over `sha`, or a create. */
  const restore = (path: string, from: NonNullable<GitBlob>, sha?: string) => {
    restored.push({ path, size: from.size, read: from.content !== null });
    if (from.content === null) return;
    operations.push(
      sha === undefined
        ? { operation: "create", path, content: from.content }
        : { operation: "update", path, content: from.content, sha },
    );
  };
  for (const { path, status } of files) {
    const { atCommit, atParent, current } = blobs[path]!;
    if (status === "added") {
      if (current === null) {
        conflicts.push(
          `${path} was added by the commit and has since been removed`,
        );
      } else if (atCommit === null || current.sha !== atCommit.sha) {
        conflicts.push(`${path} has changed since the commit`);
      } else {
        operations.push({ operation: "delete", path, sha: current.sha });
      }
    } else if (status === "removed") {
      if (current !== null) {
        conflicts.push(`${path} was removed by the commit and exists again`);
      } else if (atParent === null) {
        conflicts.push(
          `${path} is not in the commit's parent, so there is nothing to restore`,
        );
      } else {
        restore(path, atParent);
      }
    } else if (
      current === null ||
      atCommit === null ||
      current.sha !== atCommit.sha
    ) {
      conflicts.push(`${path} has changed since the commit`);
    } else if (atParent === null) {
      conflicts.push(
        `${path} is not in the commit's parent, so there is nothing to restore`,
      );
    } else {
      restore(path, atParent, current.sha);
    }
  }
  return { operations, conflicts, tooLarge: pastRestoreLimit(restored) };
}

/**
 * The files that take a revert past what it writes, largest first, as many as
 * alone pass the limit: one file in the usual case. Every file it did not
 * read is past the limit on its own, and is named however the rest add up.
 */
function pastRestoreLimit(
  restored: readonly { path: string; size: number; read: boolean }[],
): { path: string; size: number }[] {
  const total = restored.reduce((sum, { size }) => sum + size, 0);
  if (
    total <= REVERT_MAX_RESTORED_BYTES &&
    restored.every(({ read }) => read)
  ) {
    return [];
  }
  const named: { path: string; size: number }[] = [];
  let sum = 0;
  for (const { path, size, read } of [...restored].sort(
    (a, b) => b.size - a.size,
  )) {
    if (sum > REVERT_MAX_RESTORED_BYTES && read) continue;
    named.push({ path, size });
    sum += size;
  }
  return named;
}

/**
 * What a revert is told when it would restore more than it writes, such as a
 * file past the git host's 10 MiB inline limit, which it never reads whole.
 * Git undoes the same commit at any size.
 */
export const REVERT_TOO_LARGE_HINT =
  "Undo the commit over Git instead: in a clone of the ledger, run `git revert` with the commit's sha and push.";

/**
 * Refuse a plan that restores more than a revert writes, naming each file
 * that takes it past the limit, before a preview projects it or a commit
 * sends it (w31-routine/464).
 */
export function assertRestorable(commitSha: string, plan: RevertPlan): void {
  if (plan.tooLarge.length === 0) return;
  const files = plan.tooLarge
    .map(({ path, size }) => `${path} (${size} bytes)`)
    .join(", ");
  throw new OperationNotAllowedError(
    "revert commit",
    `${commitSha.slice(0, 12)} would restore ${files}, more than the ${REVERT_MAX_RESTORED_BYTES} bytes a revert writes in one commit; nothing was reverted`,
    REVERT_TOO_LARGE_HINT,
  );
}

/**
 * What a revert is told when a later commit changed a file it would restore,
 * so undoing the commit would discard that work. REST, GraphQL and MCP all
 * reach it, so it names each surface's read and file writes, as
 * `FILE_SHA_CONFLICT_HINT` does (w31-routine/405, w31-routine/407).
 */
export const REVERT_NEWER_CHANGES_HINT =
  "Read the current files (MCP `readLedgerFiles`, GraphQL `getLedgerFile`, or REST `GET` on the file) and make the change yourself with the file writes (MCP `updateLedgerFiles`, `createLedgerFiles` and `deleteLedgerFiles`; GraphQL `updateLedgerFile`, `createLedgerFile` and `deleteLedgerFile`; REST `PUT` and `DELETE` on the file). Revert only a commit whose files nothing has changed since.";

/**
 * What a revert is told when it would create a path where the commit it undoes
 * left a file or a folder: a commit that turned a file into a folder, or a
 * folder into a file. The git host checks every path a write creates against
 * the tree it starts from, where that still stands, so the undo takes two
 * writes; it names each surface's writes, the read that shows what the
 * commit removed, and `git revert` (w31-routine/463).
 */
export const REVERT_SWAP_HINT =
  "The git host checks every path a write creates against the tree it starts from, where what this commit added still stands, so one write cannot undo a commit that turned a file into a folder, or a folder into a file. Undo it in two: first delete what it added (MCP `deleteLedgerFiles`, GraphQL `deleteLedgerFile`, or REST `DELETE` on the file), then create what it removed, as its diff shows it (MCP `beancount://{owner}/{name}/commit-details{?sha}`, GraphQL `getCommitDetails`, or REST `GET /api-gateway/v1/ledgers/{owner}/{name}/commit-details`), with MCP `createLedgerFiles`, GraphQL `createLedgerFile`, or REST `PUT` on the file. Or, in a clone of the ledger, run `git revert` with the commit's sha and push.";

/**
 * What a revert of a root or merge commit is told: where each surface lists
 * the ordinary commits it can revert (w31-routine/407).
 */
export const REVERT_ORDINARY_COMMIT_HINT =
  "Pass the sha of an ordinary commit, one with a single parent, from the ledger's commits: MCP `beancount://{owner}/{name}/commits`, GraphQL `listCommits`, or REST `GET /api-gateway/v1/ledgers/{owner}/{name}/commits`.";

/**
 * What a revert is told when another write lands between its read and its
 * commit. It takes a commit, never a file `sha`, and chooses no path, so the
 * hints a lost race otherwise maps to (the file write's, w31-routine/405, or the
 * create's, w31-routine/008) name an argument it cannot send (w31-routine/406).
 */
export const REVERT_WRITE_RACE_HINT =
  "Another write changed a file this revert touches after the revert read it, so nothing was reverted. Send the same call again: it re-reads the files, then reverts the commit, or refuses naming each file a newer commit changed.";

/**
 * Commit a revert, answering a lost race in the revert's own terms.
 *
 * The revert commits against the blob shas it read, so a write that lands in
 * between refuses it. The ledger words that as a stale file `sha`, as a
 * create over a path that exists when the revert restores a removed file, or
 * not at all. Every one is a lost race here: the plan creates only paths it
 * found empty and checked for collisions. One that left the files alone is run
 * again by the write turn.
 */
export async function commitRevert<T>(commit: () => Promise<T>): Promise<T> {
  try {
    return await commit();
  } catch (error) {
    if (!(error instanceof ConflictError) || error instanceof LedgerMovedError)
      throw error;
    throw new ConflictError(
      "Ledger",
      "another write changed a file this revert touches after the revert read it; nothing was reverted",
      { hint: REVERT_WRITE_RACE_HINT },
    );
  }
}

/**
 * Each file the commit modified, as text at its parent and at the commit, for
 * telling whether the commit renamed an account (w31-routine/150). None when one of
 * them is not UTF-8 text: a rename rewrites text files only. None either when
 * the revert did not read one, never as if it were empty: what the commit did
 * to that file is unknown (w31-routine/464).
 */
export function modifiedTexts(
  files: readonly CommitFile[],
  revisions: readonly { atCommit: GitBlob; atParent: GitBlob }[],
): { path: string; before: string; after: string }[] {
  const texts: { path: string; before: string; after: string }[] = [];
  for (const [index, { path, status }] of files.entries()) {
    if (status !== "modified") continue;
    const { atCommit, atParent } = revisions[index];
    if (
      atCommit === null ||
      atParent === null ||
      atCommit.content === null ||
      atParent.content === null
    ) {
      return [];
    }
    const before = Buffer.from(atParent.content, "base64");
    const after = Buffer.from(atCommit.content, "base64");
    if (!isUtf8(before) || !isUtf8(after)) return [];
    texts.push({
      path,
      before: before.toString("utf-8"),
      after: after.toString("utf-8"),
    });
  }
  return texts;
}

/**
 * Exact same-content file renames undone by reverting a commit: each file the
 * commit added mapped to the file it removed (`addedPath` -> `removedPath`)
 * when their blob shas match as an unambiguous 1:1 pair, so pre-existing
 * bean-check errors follow the moved file back to its original path
 * (w31-routine/620).
 */
export function revertedFileRenames(
  files: readonly CommitFile[],
  revisions: readonly { atCommit: GitBlob; atParent: GitBlob }[],
): Map<string, string> {
  const addedBySha = new Map<string, string[]>();
  const removedBySha = new Map<string, string[]>();
  for (const [index, { path, status }] of files.entries()) {
    const revision = revisions[index];
    if (!revision) continue;
    if (status === "added" && revision.atCommit !== null) {
      const paths = addedBySha.get(revision.atCommit.sha) ?? [];
      paths.push(path);
      addedBySha.set(revision.atCommit.sha, paths);
    } else if (status === "removed" && revision.atParent !== null) {
      const paths = removedBySha.get(revision.atParent.sha) ?? [];
      paths.push(path);
      removedBySha.set(revision.atParent.sha, paths);
    }
  }
  const renames = new Map<string, string>();
  for (const [sha, added] of addedBySha) {
    const removed = removedBySha.get(sha);
    if (added.length === 1 && removed?.length === 1) {
      renames.set(added[0]!, removed[0]!);
    }
  }
  return renames;
}

/** The first line of a commit message. */
export function commitSubject(message: string | undefined): string {
  return (message ?? "").split("\n")[0]!.trim();
}

/** The revert's own message when the caller gives none, in git's wording. */
export function defaultRevertMessage(sha: string, subject: string): string {
  return `Revert "${subject}"\n\nThis reverts commit ${sha}.`;
}

/** What the revert does to each file, in the words a result reports. */
export function revertChanges(operations: readonly RevertOperation[]) {
  const word = {
    create: "created",
    update: "updated",
    delete: "deleted",
  } as const;
  return operations.map((operation) => ({
    path: operation.path,
    change: word[operation.operation],
  }));
}

/** The `commit` field of every write result, so its wording cannot drift across surfaces. */
export const COMMIT_SHA_DESCRIPTION =
  "The sha of the commit this write made; absent on a preview or a read.";

export const REVERT_SHA_DESCRIPTION =
  "The commit to undo: a sha that a write result returned or the commits read lists, or a branch name for its latest commit.";

export const REVERT_MESSAGE_DESCRIPTION =
  'The revert commit\'s message; defaults to `Revert "<subject>"` and the sha it reverts.';

/** The revert result's `bankMappings`, as REST, GraphQL and MCP publish it (w31-routine/150). */
export const REVERTED_BANK_MAPPINGS_DESCRIPTION =
  "Bank mappings moved back, when the commit renamed an account (renameAccount); empty otherwise.";
