import type { Experimental_DownloadFunction, ModelMessage } from "ai";
import type { IAssetStorageService } from "@/features/s3/service/asset-storage-service";
import {
  isTempAssetOwnedBy,
  S3_PREFIX_TMP,
} from "@/features/s3/temp-asset-key";
import { tempAssetTooLargeError } from "@/features/s3/temp-asset-size";
import type { Identity } from "@/server/api/identity";
import { BadUserInputError, ServiceUnavailableError } from "@/shared/errors";
import { BodyTooLargeError, readCappedBody } from "@/shared/read-capped-body";

/** What a turn needs to read the caller's own uploads. */
export interface AgentUploads {
  assetStorage: Pick<IAssetStorageService, "generateTempDownloadUrl">;
  /** The most bytes one turn downloads, all its files together. */
  maxBytes: number;
}

type AgentFile = { data: Uint8Array; mediaType: string | undefined };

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

/** Whether the providers fetch a file of this type from its URL themselves. */
function isReadByProvider(mediaType: string): boolean {
  const type = mediaType.toLowerCase();
  return (
    type === "image" ||
    type.startsWith("image/") ||
    type.startsWith("application/pdf")
  );
}

/** The URLs in the conversation's file parts that this server must read. */
function urlsToDownload(messages: ModelMessage[]): Set<string> {
  const urls = new Set<string>();
  for (const { role, content } of messages) {
    if (role !== "user" || typeof content === "string") continue;
    for (const part of content) {
      if (part.type !== "file" || isReadByProvider(part.mediaType)) continue;
      // `convertToModelMessages` gives a file as its URL; a data: URL holds
      // the file itself.
      const { data } = part;
      if (
        typeof data === "object" &&
        "type" in data &&
        data.type === "url" &&
        data.url instanceof URL &&
        data.url.protocol !== "data:"
      )
        urls.add(data.url.toString());
    }
  }
  return urls;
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

async function downloadUpload(
  url: string,
  remainingBytes: number,
  maxBytes: number,
  signal: AbortSignal,
): Promise<AgentFile> {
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
    return {
      data: await readCappedBody(response, remainingBytes),
      mediaType: response.headers.get("content-type") ?? undefined,
    };
  } catch (error) {
    if (error instanceof BodyTooLargeError)
      throw tempAssetTooLargeError("messages", maxBytes);
    if (
      error instanceof BadUserInputError ||
      error instanceof ServiceUnavailableError
    )
      throw error;
    throw new ServiceUnavailableError("File download");
  }
}

/**
 * Reads the files the model cannot fetch by URL (text, for one) before the
 * turn starts, and returns the AI SDK's download hook serving only those. A
 * URL that is not the caller's own upload is refused before anything is
 * downloaded. Each file is read once a turn, one after another, within one
 * byte budget and one deadline.
 */
export async function prepareFileDownloads(
  messages: ModelMessage[],
  identity: Identity,
  { assetStorage, maxBytes }: AgentUploads,
  abortSignal: AbortSignal,
): Promise<Experimental_DownloadFunction> {
  const uploads: { fileUrl: string; downloadUrl: string }[] = [];
  for (const fileUrl of urlsToDownload(messages))
    uploads.push({
      fileUrl,
      downloadUrl: await presignOwnUpload(fileUrl, identity, assetStorage),
    });

  const files = new Map<string, AgentFile>();
  const signal = AbortSignal.any([
    abortSignal,
    AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  ]);
  let remainingBytes = maxBytes;
  for (const { fileUrl, downloadUrl } of uploads) {
    const file = await downloadUpload(
      downloadUrl,
      remainingBytes,
      maxBytes,
      signal,
    );
    remainingBytes -= file.data.byteLength;
    files.set(fileUrl, file);
  }

  return async (requested) =>
    requested.map(({ url, isUrlSupportedByModel }) => {
      if (isUrlSupportedByModel) return null;
      const file = files.get(url.toString());
      if (!file) throw refusedFileError();
      return file;
    });
}
