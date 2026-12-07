import { isUtf8 } from "buffer";
import { ConflictError } from "@/shared/errors";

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

/** A file as the git host holds it at one revision: its blob sha and base64 content. */
export type GitBlob = { sha: string; content: string } | null;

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
        operations.push({
          operation: "create",
          path,
          content: atParent.content,
        });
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
      operations.push({
        operation: "update",
        path,
        content: atParent.content,
        sha: current.sha,
      });
    }
  }
  return { operations, conflicts };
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
 * found empty and checked for collisions.
 */
export async function commitRevert<T>(commit: () => Promise<T>): Promise<T> {
  try {
    return await commit();
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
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
 * them is not UTF-8 text: a rename rewrites text files only.
 */
export function modifiedTexts(
  files: readonly CommitFile[],
  revisions: readonly { atCommit: GitBlob; atParent: GitBlob }[],
): { path: string; before: string; after: string }[] {
  const texts: { path: string; before: string; after: string }[] = [];
  for (const [index, { path, status }] of files.entries()) {
    if (status !== "modified") continue;
    const { atCommit, atParent } = revisions[index];
    if (!atCommit || !atParent) return [];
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
