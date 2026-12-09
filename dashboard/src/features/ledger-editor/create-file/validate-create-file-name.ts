import {
  filePathIssue,
  type FilePathIssue,
} from "../shared/lib/file-path-issue";
import { existingNameFor } from "../shared/lib/portable-path-key";

export type CreateFileNameIssue =
  | "empty"
  | FilePathIssue
  | "exists"
  /** The folder holds the name in another letter case or Unicode form. */
  | "twin"
  /** The folder's names are not known yet, so a clash cannot be ruled out. */
  | "unchecked"
  | null;

/**
 * What stops `filename` (possibly nested under `dirPath`) from being created.
 * `existingNames` is the target folder's listing, or null while it is unknown.
 */
export function createFileNameIssue(
  filename: string,
  existingNames: ReadonlyArray<string> | null,
  dirPath = "",
): CreateFileNameIssue {
  const trimmed = filename.trim();
  if (!trimmed) return "empty";
  const fullPath = dirPath ? `${dirPath}/${trimmed}` : trimmed;
  const pathIssue = filePathIssue(fullPath);
  if (pathIssue) return pathIssue;
  // Nested paths (a/b/c.bean) create into missing dirs; only a single
  // segment can collide with the current directory listing.
  if (trimmed.includes("/")) return null;
  if (existingNames === null) return "unchecked";
  const existing = existingNameFor(trimmed, existingNames);
  return existing === null ? null : existing === trimmed ? "exists" : "twin";
}
