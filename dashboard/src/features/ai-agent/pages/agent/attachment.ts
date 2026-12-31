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

/** The image types the API passes to the model; it refuses any other. */
const READABLE_IMAGE_TYPE = /^image\/(?:jpe?g|png|gif|webp)$/;
const READABLE_TYPE =
  /^(?:text\/.+|application\/(?:pdf|json|xml|x-ofx|vnd\.intu\.qfx|(?:x-)?qif))$/;
const READABLE_EXTENSION =
  /\.(?:pdf|csv|ofx|qfx|qif|txt|text|json|xml|jpe?g|png|gif|webp)$/i;

/**
 * Whether the API reads this file, by backend-v2's rule (`agent-file-parts`):
 * an image by its type, any other file by its type or its extension. Browsers
 * give an OFX no type, and Windows gives a CSV Excel's. The check is needed
 * because the picker's "All files" skips `ATTACHMENT_ACCEPT`.
 */
function isReadableFile({ name, type }: File): boolean {
  const mediaType = type.split(";")[0].trim().toLowerCase();
  if (mediaType.startsWith("image/"))
    return READABLE_IMAGE_TYPE.test(mediaType);
  return READABLE_TYPE.test(mediaType) || READABLE_EXTENSION.test(name);
}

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
  /** Refused before upload (its type or its size): trying again cannot help. */
  refused?: boolean;
}

function previewUrlOf(file: File): string | undefined {
  return file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;
}

let stagedFileIdCounter = 0;

/** Test-only: reset the id counter between cases. */
export function resetStagedFileIdCounterForTests(): void {
  stagedFileIdCounter = 0;
}

/**
 * Stage chosen files. One the assistant cannot read, or one over
 * `MAX_ATTACHMENT_BYTES`, is staged already refused with its reason, so it is
 * never uploaded.
 */
export function createStagedEntries(
  files: File[],
  reasons: { unreadable: string; tooLarge: string },
): StagedFile[] {
  return files.map((file) => {
    const id = `staged-${++stagedFileIdCounter}`;
    const refusal = !isReadableFile(file)
      ? reasons.unreadable
      : file.size > MAX_ATTACHMENT_BYTES
        ? reasons.tooLarge
        : undefined;
    if (refusal !== undefined) {
      return { id, file, uploading: false, error: refusal, refused: true };
    }
    return {
      id,
      file,
      uploading: true,
      previewObjectUrl: previewUrlOf(file),
    };
  });
}

/**
 * The files of a message taken back from the conversation, staged as they
 * were: uploaded, with new previews for the ones its sending revoked.
 */
export function restageSentFiles(sent: StagedFile[]): StagedFile[] {
  return sent.map((entry) => ({
    ...entry,
    previewObjectUrl: previewUrlOf(entry.file),
  }));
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
