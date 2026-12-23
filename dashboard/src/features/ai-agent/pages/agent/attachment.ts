/**
 * The largest attachment the API reads: backend-v2's `tempAssetMaxBytes`, which
 * the upload-URL descriptions publish. The upload itself would succeed, and the
 * parse would then refuse the file, so the page refuses it before uploading.
 */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/**
 * The files the assistant reads, as the picker offers them. It reads no
 * spreadsheet workbook, and no other image type (HEIC, TIFF, SVG).
 */
export const ATTACHMENT_ACCEPT =
  "image/jpeg,image/png,image/gif,image/webp,.pdf,.csv,.ofx,.qfx";

export interface StagedFile {
  /** Stable identity for upload callbacks and chip keys across removals. */
  id: string;
  file: File;
  /** S3 objectKey — set after the S3 PUT upload completes. */
  objectKey?: string;
  /** Local object URL for image preview while uploading. Must be revoked on cleanup. */
  previewObjectUrl?: string;
  uploading: boolean;
  error?: string;
  /** Refused before upload (over `MAX_ATTACHMENT_BYTES`): trying again cannot help. */
  refused?: boolean;
}

let stagedFileIdCounter = 0;

/** Test-only: reset the id counter between cases. */
export function resetStagedFileIdCounterForTests(): void {
  stagedFileIdCounter = 0;
}

/**
 * Stage chosen files. One over `MAX_ATTACHMENT_BYTES` is staged already
 * refused, with `tooLarge` as its reason, so it is never uploaded.
 */
export function createStagedEntries(
  files: File[],
  tooLarge: string,
): StagedFile[] {
  return files.map((file) => {
    const id = `staged-${++stagedFileIdCounter}`;
    if (file.size > MAX_ATTACHMENT_BYTES) {
      return { id, file, uploading: false, error: tooLarge, refused: true };
    }
    return {
      id,
      file,
      uploading: true,
      previewObjectUrl: file.type.startsWith("image/")
        ? URL.createObjectURL(file)
        : undefined,
    };
  });
}

export function isStagedFileReady(
  stagedFile: StagedFile,
): stagedFile is StagedFile & { objectKey: string } {
  return !stagedFile.uploading && !stagedFile.error && !!stagedFile.objectKey;
}

export function markStagedUploadSucceeded(
  staged: StagedFile[],
  id: string,
  objectKey: string,
): StagedFile[] {
  return staged.map((sf) =>
    sf.id === id ? { ...sf, uploading: false, objectKey } : sf,
  );
}

export function markStagedUploadFailed(
  staged: StagedFile[],
  id: string,
  error: string,
): StagedFile[] {
  return staged.map((sf) =>
    sf.id === id ? { ...sf, uploading: false, error } : sf,
  );
}

export function removeStagedFile(
  staged: StagedFile[],
  id: string,
): StagedFile[] {
  const removed = staged.find((sf) => sf.id === id);
  if (removed?.previewObjectUrl) {
    URL.revokeObjectURL(removed.previewObjectUrl);
  }
  return staged.filter((sf) => sf.id !== id);
}
