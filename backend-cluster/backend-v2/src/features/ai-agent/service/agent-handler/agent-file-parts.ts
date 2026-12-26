import type {
  Experimental_DownloadFunction,
  FilePart,
  ModelMessage,
  TextPart,
} from "ai";
import {
  decodeTextUpload,
  UndecodableTextError,
} from "@/features/llm/utils/decode-text-upload";
import {
  classifyFile,
  isUnreadableFile,
  MODEL_IMAGE_TYPES,
  uploadedMediaType,
} from "@/features/llm/utils/media-type-utils";
import type { IAssetStorageService } from "@/features/s3/service/asset-storage-service";
import {
  isTempAssetOwnedBy,
  S3_PREFIX_TMP,
} from "@/features/s3/temp-asset-key";
import { tempAssetTooLargeError } from "@/features/s3/temp-asset-size";
import type { Identity } from "@/server/api/identity";
import { BadUserInputError, ServiceUnavailableError } from "@/shared/errors";
import { mediaTypeCharset, mediaTypeEssence } from "@/shared/media-type";
import { BodyTooLargeError, readCappedBody } from "@/shared/read-capped-body";

/** What a turn needs to read the caller's own uploads. */
export interface AgentUploads {
  assetStorage: Pick<IAssetStorageService, "generateTempDownloadUrl">;
  /** The most bytes one turn downloads, all its files together. */
  maxBytes: number;
}

/** How long a turn's downloads may take, all its files together. */
const DOWNLOAD_TIMEOUT_MS = 30_000;

/** The object key a storage URL's path ends with, in either bucket style. */
const KEY_IN_PATH = new RegExp(`/(${S3_PREFIX_TMP}/[^/]+/[^/]+)$`);

function refusedFileError(): BadUserInputError {
  return new BadUserInputError(
    "messages has a file URL that is not one of your uploads",
    "messages",
    "Upload the file and send its download URL. Only images and PDFs may be linked from elsewhere.",
  );
}

function unreadableFileError(mediaType: string): BadUserInputError {
  return new BadUserInputError(
    `messages has a file of a type the assistant cannot read: ${mediaType}`,
    "messages",
    "Start a new conversation and attach a CSV, OFX, QIF, PDF, JPEG, PNG, GIF or WEBP file. Save a spreadsheet as CSV first.",
  );
}

/**
 * Whether a type names an image format the models do not read (HEIC, TIFF,
 * SVG). `image` and `image/*` name no format, and `image/jpg` is a common
 * misspelling of JPEG, so the provider reads those.
 */
function isUnreadableImage(mediaType: string): boolean {
  const type = mediaTypeEssence(mediaType);
  return (
    type !== undefined &&
    type.startsWith("image/") &&
    type !== "image/jpg" &&
    !MODEL_IMAGE_TYPES.has(type)
  );
}

/** Whether the providers fetch a file of this type from its URL themselves. */
function isReadByProvider(mediaType: string): boolean {
  const type = mediaType.toLowerCase();
  return (
    type === "image" ||
    type.startsWith("image/") ||
    type.startsWith("application/pdf")
  );
}

/**
 * The URL a file part carries, or undefined for one the provider already
 * holds. `convertToModelMessages` gives every other file as its URL.
 */
function fileUrlOf({ data }: FilePart): URL | undefined {
  return typeof data === "object" &&
    "type" in data &&
    data.type === "url" &&
    data.url instanceof URL
    ? data.url
    : undefined;
}

/**
 * The type a file is read as: its declared one, or the one its URL's extension
 * names when the models read no such type. Browsers give an OFX no type, and
 * Windows gives a CSV Excel's.
 */
function readableMediaType(declared: string, { pathname }: URL): string {
  const mediaType = uploadedMediaType(declared, pathname);
  if (mediaType && !isUnreadableFile("", mediaType)) return mediaType;
  const named = uploadedMediaType(undefined, pathname);
  if (named && !isUnreadableFile("", named)) return named;
  throw unreadableFileError(mediaType ?? declared);
}

/**
 * A fresh download URL for the caller's own upload that `fileUrl` names, and
 * a refusal for anything else. The key is taken from the path and presigned
 * again, and the two must be the same object, so the request goes to this
 * deployment's storage whatever the client sent.
 */
async function presignOwnUpload(
  fileUrl: string,
  identity: Identity,
  assetStorage: AgentUploads["assetStorage"],
): Promise<string> {
  const { origin, pathname } = new URL(fileUrl);
  const objectKey = KEY_IN_PATH.exec(pathname)?.[1];
  if (!objectKey || !isTempAssetOwnedBy(objectKey, identity.userId))
    throw refusedFileError();
  const { downloadUrl } = await assetStorage.generateTempDownloadUrl(
    identity,
    objectKey,
  );
  const own = new URL(downloadUrl);
  if (own.origin !== origin || own.pathname !== pathname)
    throw refusedFileError();
  return downloadUrl;
}

async function readTextFile(
  url: string,
  remainingBytes: number,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ text: string; byteLength: number }> {
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404)
        throw new BadUserInputError(
          "messages has an uploaded file that no longer exists",
          "messages",
          "Upload the file again, or start a new conversation.",
        );
      throw new ServiceUnavailableError(`File download (${response.status})`);
    }
    const bytes = await readCappedBody(response, remainingBytes);
    const charset = mediaTypeCharset(
      response.headers.get("content-type") ?? undefined,
    );
    return {
      text: decodeTextUpload(bytes, charset),
      byteLength: bytes.byteLength,
    };
  } catch (error) {
    if (error instanceof BodyTooLargeError)
      throw tempAssetTooLargeError("messages", maxBytes);
    if (error instanceof UndecodableTextError)
      throw new BadUserInputError(
        `messages has a text file that cannot be read; ${error.message}`,
        "messages",
        "Start a new conversation and attach the file saved as UTF-8.",
      );
    if (
      error instanceof BadUserInputError ||
      error instanceof ServiceUnavailableError
    )
      throw error;
    throw new ServiceUnavailableError("File download");
  }
}

/**
 * The conversation with each text file (CSV, OFX, plain text) replaced by its
 * content as a text part, since the providers take only images and PDFs as
 * files. A file that is neither, an image in a format the models do not read,
 * and a URL that is not the caller's own upload, are refused before anything
 * is downloaded. Each file is read once a turn, one after another, within one
 * byte budget and one deadline.
 */
export async function inlineTextFiles(
  messages: ModelMessage[],
  identity: Identity,
  { assetStorage, maxBytes }: AgentUploads,
  abortSignal: AbortSignal,
): Promise<ModelMessage[]> {
  const downloadUrls = new Map<string, string>();
  const readableParts = new Map<FilePart, FilePart>();
  const textParts = new Map<FilePart, string>();
  for (const { role, content } of messages) {
    if (role !== "user" || typeof content === "string") continue;
    for (const part of content) {
      if (part.type !== "file") continue;
      if (isUnreadableImage(part.mediaType))
        throw unreadableFileError(part.mediaType);
      if (isReadByProvider(part.mediaType)) continue;
      const url = fileUrlOf(part);
      if (!url) continue;
      const mediaType = readableMediaType(part.mediaType, url);
      if (classifyFile("", mediaType) !== "text") {
        readableParts.set(part, { ...part, mediaType });
        continue;
      }
      const fileUrl = url.toString();
      textParts.set(part, fileUrl);
      // A data: URL holds the file itself.
      if (!downloadUrls.has(fileUrl))
        downloadUrls.set(
          fileUrl,
          url.protocol === "data:"
            ? fileUrl
            : await presignOwnUpload(fileUrl, identity, assetStorage),
        );
    }
  }

  const texts = new Map<string, string>();
  const signal = AbortSignal.any([
    abortSignal,
    AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  ]);
  let remainingBytes = maxBytes;
  for (const [fileUrl, downloadUrl] of downloadUrls) {
    const { text, byteLength } = await readTextFile(
      downloadUrl,
      remainingBytes,
      maxBytes,
      signal,
    );
    remainingBytes -= byteLength;
    texts.set(fileUrl, text);
  }

  const inlined = (part: FilePart): FilePart | TextPart => {
    const fileUrl = textParts.get(part);
    if (fileUrl === undefined) return readableParts.get(part) ?? part;
    return {
      type: "text",
      text: `[Content of the attached file ${JSON.stringify(part.filename ?? "file")}]\n${texts.get(fileUrl)}`,
    };
  };
  return messages.map((message) =>
    message.role !== "user" || typeof message.content === "string"
      ? message
      : {
          ...message,
          content: message.content.map((part) =>
            part.type === "file" ? inlined(part) : part,
          ),
        },
  );
}

/**
 * The AI SDK's download hook for a turn: the provider fetches the images and
 * PDFs, and this server downloads nothing a message names.
 */
export const refuseDownloads: Experimental_DownloadFunction = async (
  requested,
) =>
  requested.map(({ isUrlSupportedByModel }) => {
    if (!isUrlSupportedByModel) throw refusedFileError();
    return null;
  });
