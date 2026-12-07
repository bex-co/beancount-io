import { FILE_SHA_CONFLICT_HINT } from "@/foundation/fava";
import { ConflictError } from "@/shared/errors";

/**
 * A whole-file write or a delete from an old read would drop whatever landed
 * since; the caller's `sha` names the version it read (w23-routine/039). Its own hint,
 * because the CONFLICT category's names an entry-hash lookup that cannot
 * satisfy a file version check (w23-routine/147). The same hint as a write Gitea's own
 * check refuses at commit time, when the other write lands during the gate
 * (w31-routine/405).
 */
export function staleFileConflict(path: string): ConflictError {
  return new ConflictError(
    "File",
    `${path} changed since you read it; re-read it and retry`,
    { hint: FILE_SHA_CONFLICT_HINT },
  );
}
