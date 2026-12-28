import { isSaveConflict } from "../file-editor/components/ledger-file-view/save-conflict";
import {
  canIncludeNewFile,
  isFileIncluded,
} from "../create-file/include-new-file";
import {
  FileNameTakenError,
  findCreatedFile,
} from "../shared/lib/find-created-file";

/**
 * After an upload that failed: returns when the ledger holds the file all the
 * same (`findCreatedFile`), with the paths its lost answer would have named as
 * included by nothing. Otherwise throws why the upload stops there. It only
 * reads: a chosen file does not change, so there is never a newer text to
 * write, and nothing in the ledger is replaced (w23-routine/558).
 */
export async function recoverUploadedFile(
  upload: Parameters<typeof findCreatedFile>[0],
): Promise<string[]> {
  const { client, ledgerId, path, earlierOpen, error } = upload;
  const { made } = await findCreatedFile(upload);
  if (!made) {
    // The refusal of a taken name has its own words. After a lost answer there
    // is none, or it could have been about this page's own file.
    throw isSaveConflict(error) && !earlierOpen
      ? error
      : new FileNameTakenError();
  }
  if (!canIncludeNewFile(path)) return [];
  const included = await isFileIncluded(client, ledgerId, path).catch(
    () => undefined,
  );
  return included === false ? [path] : [];
}
