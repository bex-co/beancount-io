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
import { estimateInlinedTextTokens } from "@/features/llm/utils/estimate-model-call-tokens";
import {
  classifyFile,
  isUnreadableFile,
  MODEL_IMAGE_TYPES,
  uploadedMediaType,
} from "@/features/llm/utils/media-type-utils";
import type { AllowanceTooSmallError } from "@/features/feature-usage/service/ai-cfo-usage-service";
import type { IAssetStorageService } from "@/features/s3/service/asset-storage-service";
import {
  isTempAssetOwnedBy,
  S3_PREFIX_TMP,
} from "@/features/s3/temp-asset-key";
import { formatTempAssetLimit, KIB } from "@/features/s3/temp-asset-size";
import type { Identity } from "@/server/api/identity";
import {
  BadUserInputError,
  DomainError,
  ErrorCategory,
  NotFoundError,
  ServiceUnavailableError,
} from "@/shared/errors";
import { echoValue } from "@/shared/errors/bound-echoes";
import { mediaTypeCharset, mediaTypeEssence } from "@/shared/media-type";
import { BodyTooLargeError, readCappedBody } from "@/shared/read-capped-body";

/** What a turn needs to read the caller's own uploads. */
export interface AgentUploads {
  assetStorage: Pick<IAssetStorageService, "generateTempDownloadUrl">;
  /**
   * The most bytes one turn downloads, all its files together: the
   * `tempAssetMaxBytes` storage also refuses to sign one upload over.
   */
  maxBytes: number;
  /** The most text the model is given from files, all together, in bytes. */
  maxTextBytes: number;
}

/** How long a turn's downloads may take, all its files together. */
const DOWNLOAD_TIMEOUT_MS = 30_000;

/** An upload's path in storage: the bucket's root, the owner and the name. */
const UPLOAD_PATH = new RegExp(`^(.*/)${S3_PREFIX_TMP}/([^/]+)/([^/]+)$`);

/**
 * Why the model is not given an attached file: the `reasonCode` of the refusal
 * of a turn that sends it, and what the note that takes its place in an
 * earlier message tells the model.
 */
const UNREAD = {
  foreign: {
    reasonCode: "ATTACHMENT_NOT_OWNED",
    note: "it is not one of the user's own uploads",
  },
  gone: {
    reasonCode: "ATTACHMENT_GONE",
    note: "its upload no longer exists (recording a receipt deletes its upload)",
  },
  tooLarge: {
    reasonCode: "ATTACHMENTS_TOO_LARGE",
    note: "the files in this conversation are together larger than one turn can read",
  },
  oversized: {
    reasonCode: "ATTACHMENTS_TOO_LARGE",
    note: "it is larger than one turn can read",
  },
  undecodable: {
    reasonCode: "ATTACHMENT_UNDECODABLE",
    note: "its text is in an encoding that could not be decoded",
  },
  unsupported: {
    reasonCode: "ATTACHMENT_UNREADABLE",
    note: "the assistant cannot read files of its type",
  },
} as const;
type UnreadReason = keyof typeof UNREAD;

/** A file the model is not given, and what to do about it. */
class UnreadFileError extends Error {
  constructor(
    readonly reason: UnreadReason,
    message: string,
    readonly hint: string,
    readonly limitBytes?: number,
  ) {
    super(message);
  }
}

/**
 * The answer to a turn that sends a file the model is not given (400
 * `BAD_USER_INPUT`). A client tells its user which file and why from
 * `filename` and `reasonCode`, and of a size refusal the limit from
 * `limitBytes`. The message is logged, so it leaves the name out.
 */
class AttachmentRefusedError extends DomainError {
  constructor(
    message: string,
    { filename }: Pick<FilePart, "filename">,
    metadata: {
      reasonCode: string;
      limitBytes?: number;
      blockedUntil?: string;
      hint: string;
    },
  ) {
    super(ErrorCategory.BAD_USER_INPUT, message, {
      field: "messages",
      ...(filename && { filename: echoValue(String(filename)) }),
      ...metadata,
    });
  }
}

function unreadFileRefusal(
  { reason, message, hint, limitBytes }: UnreadFileError,
  part: Pick<FilePart, "filename"> = {},
): AttachmentRefusedError {
  return new AttachmentRefusedError(message, part, {
    reasonCode: UNREAD[reason].reasonCode,
    ...(limitBytes !== undefined && { limitBytes }),
    hint,
  });
}

/** A text file of the message being sent, and what its text costs. */
export interface SentText {
  part: FilePart;
  bytes: number;
  /** Its share of the hold for the model call that reads it. */
  tokens: number;
}

const sum = (values: number[]) =>
  values.reduce((total, value) => total + value, 0);

/** What a message's text files must have left of the month's allowance. */
export function sentTextTokens(sent: SentText[]): number {
  return sum(sent.map(({ tokens }) => tokens));
}

/**
 * The refusal of a message whose text files, together, need more tokens than
 * are `left` of the month's allowance (ADR 0011 D4). It names the first file
 * that does not fit after the ones before it. `limitBytes` is how much text
 * like theirs still fits, in whole KiB: 0 when less than one does.
 */
export function overAllowanceRefusal(
  sent: SentText[],
  left: AllowanceTooSmallError,
): AttachmentRefusedError {
  let needed = 0;
  const { part } =
    sent.find(({ tokens }) => (needed += tokens) > left.tokensLeft) ?? sent[0];
  const bytesPerToken =
    sum(sent.map(({ bytes }) => bytes)) / sentTextTokens(sent);
  const limitBytes = Math.floor((left.tokensLeft * bytesPerToken) / KIB) * KIB;
  const smaller =
    limitBytes > 0
      ? `Attach at most ${formatTempAssetLimit(limitBytes)} of text files to one message, such as a shorter date range,`
      : "Send the message without its text files,";
  return new AttachmentRefusedError(
    "messages has text files that need more AI tokens than are left of the month's allowance",
    part,
    {
      reasonCode: "ATTACHMENT_OVER_ALLOWANCE",
      limitBytes,
      blockedUntil: left.blockedUntil,
      hint: `${smaller} or wait until the allowance renews at ${left.blockedUntil}.`,
    },
  );
}

function foreignFileError(): UnreadFileError {
  return new UnreadFileError(
    "foreign",
    "messages has a file URL that is not one of your uploads",
    "Upload the file and send its download URL. Only images and PDFs may be linked from elsewhere.",
  );
}

function unsupportedFileError(mediaType: string): UnreadFileError {
  return new UnreadFileError(
    "unsupported",
    `messages has a file of a type the assistant cannot read: ${mediaType}`,
    "Attach a CSV, OFX, QIF, PDF, JPEG, PNG, GIF or WEBP file instead. Save a spreadsheet as CSV first.",
  );
}

function goneFileError(): UnreadFileError {
  return new UnreadFileError(
    "gone",
    "messages has an uploaded file that no longer exists",
    "Upload the file again and send its new download URL.",
  );
}

function undecodableFileError(why: string): UnreadFileError {
  return new UnreadFileError(
    "undecodable",
    `messages has a text file that cannot be read; ${why}`,
    "Save the file as UTF-8 and attach it again.",
  );
}

/** The budget is the turn's, so no one file need be over it. */
function tooLargeFilesError(maxTextBytes: number): UnreadFileError {
  const limit = formatTempAssetLimit(maxTextBytes);
  return new UnreadFileError(
    "tooLarge",
    `messages has text files that are together larger than ${limit}`,
    `Attach at most ${limit} of text files to one message: send fewer, or export a long statement as shorter date ranges.`,
    maxTextBytes,
  );
}

/** One upload over the cap, which storage does not sign. */
function oversizedFileError(maxBytes: number): UnreadFileError {
  const limit = formatTempAssetLimit(maxBytes);
  return new UnreadFileError(
    "oversized",
    `messages has a file larger than ${limit}`,
    `Attach a file of at most ${limit}: export a long statement as shorter date ranges, or save a scan or photo at a lower resolution.`,
    maxBytes,
  );
}

/**
 * Why the caller's upload of a name cannot be signed: none is stored under
 * it (`NOT_FOUND`), or it is over the cap (`BAD_USER_INPUT`, the only input
 * refusal a key of the issued shape gets). A URL that names another user's
 * upload is refused as theirs either way. Anything else, such as the 503 of
 * a storage outage, is left as it is.
 */
function unsignedUploadError(
  error: unknown,
  isOwn: boolean,
  maxBytes: number,
): unknown {
  if (!(error instanceof NotFoundError || error instanceof BadUserInputError))
    return error;
  if (!isOwn) return foreignFileError();
  return error instanceof NotFoundError
    ? goneFileError()
    : oversizedFileError(maxBytes);
}

/**
 * A file's name, quoted for text the model reads. The client chose it, so it
 * is kept to one short line that cannot leave its quotes, and one that is a
 * path or a URL to its last segment, without the query a signature sits in.
 */
function quotedName({ filename }: FilePart): string {
  const name = String(filename ?? "")
    .split("?")[0]
    .split("/")
    .slice(-1)[0]
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ")
    .trim();
  return JSON.stringify(echoValue(name) || "file");
}

/** What the model is told in place of a file it is not given. */
function unreadNote(part: FilePart, reason: UnreadReason): TextPart {
  return {
    type: "text",
    text: `[The attached file ${quotedName(part)} was not read: ${UNREAD[reason].note}.]`,
  };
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
  throw unsupportedFileError(mediaType ?? declared);
}

/**
 * A fresh download URL for the caller's own upload that `url` names, or
 * undefined for a file hosted outside this deployment's storage. Another
 * user's upload is refused, and so is an own upload that is gone or over the
 * cap, which storage does not sign. Only a key under the caller's own prefix
 * is ever signed, whichever owner the URL names, and the result tells whether
 * the URL is in this storage, so a request goes there whatever the client
 * sent.
 */
async function signOwnUpload(
  { origin, pathname }: URL,
  identity: Identity,
  { assetStorage, maxBytes }: AgentUploads,
): Promise<string | undefined> {
  const [, root, owner, name] = UPLOAD_PATH.exec(pathname) ?? [];
  const objectKey = `${S3_PREFIX_TMP}/${identity.userId}/${name}`;
  if (!name || !isTempAssetOwnedBy(objectKey, identity.userId))
    return undefined;
  const { downloadUrl } = await assetStorage
    .generateTempDownloadUrl(identity, objectKey)
    .catch((error: unknown) => {
      throw unsignedUploadError(error, owner === identity.userId, maxBytes);
    });
  const own = new URL(downloadUrl);
  if (own.origin !== origin || own.pathname !== `${root}${objectKey}`)
    return undefined;
  if (owner !== identity.userId) throw foreignFileError();
  return downloadUrl;
}

/** An attached file the model can be given, before anything is downloaded. */
interface LocatedFile {
  /** The part as the provider reads it: an own upload has a fresh link. */
  part: FilePart;
  /** Set for a text file, which the providers do not take as a file. */
  isText: boolean;
  /** Where this server reads it, unless only the provider does. */
  downloadUrl?: string;
}

/**
 * Where a file is and what it is read as, or its refusal. An image or a PDF
 * may be hosted elsewhere, where the provider fetches it; a text file is the
 * caller's own upload, or holds itself in a `data:` URL.
 */
async function locateFile(
  part: FilePart,
  identity: Identity,
  uploads: AgentUploads,
): Promise<LocatedFile> {
  if (isUnreadableImage(part.mediaType))
    throw unsupportedFileError(part.mediaType);
  const url = fileUrlOf(part);
  if (!url) return { part, isText: false };
  const mediaType = isReadByProvider(part.mediaType)
    ? part.mediaType
    : readableMediaType(part.mediaType, url);
  const isText = classifyFile("", mediaType) === "text";
  const located = { ...part, mediaType };
  if (url.protocol === "data:")
    return {
      part: located,
      isText,
      ...(isText && { downloadUrl: url.toString() }),
    };
  const isWeb = url.protocol === "https:" || url.protocol === "http:";
  const downloadUrl = isWeb
    ? await signOwnUpload(url, identity, uploads)
    : undefined;
  if (downloadUrl)
    return {
      part: { ...located, data: { type: "url", url: new URL(downloadUrl) } },
      isText,
      downloadUrl,
    };
  if (isText || !isWeb) throw foreignFileError();
  return { part: located, isText };
}

/**
 * One turn's downloads of the caller's uploads, within one byte budget and
 * one deadline, and the text they give the model, within what it can hold. A
 * file that does not fit leaves that room to the others. A store that does not
 * answer, or answers with a failure of its own, is a 503: the file may well be
 * readable on the next try.
 */
class TurnDownloads {
  private readonly texts = new Map<string, Promise<string>>();
  private readonly signal: AbortSignal;
  private readonly maxTextBytes: number;
  private remainingBytes: number;
  private remainingTextBytes: number;

  constructor(
    { maxBytes, maxTextBytes }: AgentUploads,
    abortSignal: AbortSignal,
  ) {
    this.maxTextBytes = Math.min(maxTextBytes, maxBytes);
    this.remainingBytes = maxBytes;
    this.remainingTextBytes = this.maxTextBytes;
    this.signal = AbortSignal.any([
      abortSignal,
      AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    ]);
  }

  /** Refuses an upload that is gone, reading none of it. */
  assertExists(url: string): Promise<void> {
    return this.download(url, async ({ body }) => body?.cancel());
  }

  /**
   * A text file's content. It is downloaded once however often it is
   * attached, but the model is given it each time.
   */
  async text(url: string): Promise<string> {
    const file = url.startsWith("data:") ? url : new URL(url).pathname;
    const reading = this.texts.get(file) ?? this.readText(url);
    this.texts.set(file, reading);
    const text = await reading;
    const bytes = Buffer.byteLength(text);
    if (bytes > this.remainingTextBytes)
      throw tooLargeFilesError(this.maxTextBytes);
    this.remainingTextBytes -= bytes;
    return text;
  }

  private async readText(url: string): Promise<string> {
    if (this.remainingBytes < 0) throw tooLargeFilesError(this.maxTextBytes);
    return this.download(url, async (response) => {
      const bytes = await this.readWithinBudget(response);
      const charset = mediaTypeCharset(
        response.headers.get("content-type") ?? undefined,
      );
      try {
        return decodeTextUpload(bytes, charset);
      } catch (error) {
        if (error instanceof UndecodableTextError)
          throw undecodableFileError(error.message);
        throw error;
      }
    });
  }

  /** The budget pays for what was downloaded, of a refused file too. */
  private async readWithinBudget(response: Response): Promise<Uint8Array> {
    try {
      const bytes = await readCappedBody(
        response,
        Math.min(this.remainingBytes, this.maxTextBytes),
      );
      this.remainingBytes -= bytes.byteLength;
      return bytes;
    } catch (error) {
      if (!(error instanceof BodyTooLargeError)) throw error;
      this.remainingBytes -= error.readBytes;
      throw tooLargeFilesError(this.maxTextBytes);
    }
  }

  private async download<T>(
    url: string,
    read: (response: Response) => Promise<T>,
  ): Promise<T> {
    try {
      const response = await fetch(url, { signal: this.signal });
      if (response.ok) return await read(response);
      await response.body?.cancel();
      // S3 answers 403 for a missing object when the credentials may not list
      // the bucket. The link was just signed, so it has not expired.
      if (response.status === 404 || response.status === 403)
        throw goneFileError();
      throw new ServiceUnavailableError(`File download (${response.status})`);
    } catch (error) {
      if (
        error instanceof UnreadFileError ||
        error instanceof ServiceUnavailableError
      )
        throw error;
      throw new ServiceUnavailableError("File download");
    }
  }
}

function filePartsOf({ role, content }: ModelMessage): FilePart[] {
  return role === "user" && typeof content !== "string"
    ? content.filter((part) => part.type === "file")
    : [];
}

function replaceFileParts(
  messages: ModelMessage[],
  replace: (part: FilePart) => FilePart | TextPart,
): ModelMessage[] {
  return messages.map((message) =>
    message.role !== "user" || typeof message.content === "string"
      ? message
      : {
          ...message,
          content: message.content.map((part) =>
            part.type === "file" ? replace(part) : part,
          ),
        },
  );
}

/**
 * The conversation with every attached file as the model can read it this
 * turn. A text file (CSV, OFX, plain text) becomes a text part with its
 * content, since the providers take only images and PDFs as files. The
 * caller's own image or PDF gets a fresh link, because the client re-sends
 * the one it was first given, which has expired by a later turn.
 *
 * A file the model cannot be given refuses the turn that sends it. In an
 * earlier message a note takes its place: the client re-sends the whole
 * conversation, so refusing it again would end the conversation. Nothing is
 * downloaded until every file is located, and the newest files are read
 * first, so an old one never uses up the byte budget of one just sent.
 *
 * `sentTexts` are the text files of the message being sent, in its order. An
 * earlier message's are not among them: they were accepted when it was sent.
 */
export async function resolveFileParts(
  messages: ModelMessage[],
  identity: Identity,
  uploads: AgentUploads,
  abortSignal: AbortSignal,
): Promise<{ messages: ModelMessage[]; sentTexts: SentText[] }> {
  const justSent = new Set(messages.slice(-1).flatMap(filePartsOf));
  const resolved = new Map<FilePart, FilePart | TextPart>();
  const resolve = async (part: FilePart, step: () => Promise<void>) => {
    try {
      await step();
    } catch (error) {
      if (!(error instanceof UnreadFileError)) throw error;
      if (justSent.has(part)) throw unreadFileRefusal(error, part);
      resolved.set(part, unreadNote(part, error.reason));
    }
  };

  const located = new Map<FilePart, LocatedFile>();
  for (const part of messages.toReversed().flatMap(filePartsOf))
    await resolve(part, async () => {
      const file = await locateFile(part, identity, uploads);
      resolved.set(part, file.part);
      located.set(part, file);
    });

  const downloads = new TurnDownloads(uploads, abortSignal);
  const sentTexts: SentText[] = [];
  for (const [part, { isText, downloadUrl }] of located)
    await resolve(part, async () => {
      if (!downloadUrl) return;
      if (!isText) return downloads.assertExists(downloadUrl);
      const text = await downloads.text(downloadUrl);
      if (justSent.has(part))
        sentTexts.push({
          part,
          bytes: Buffer.byteLength(text),
          tokens: estimateInlinedTextTokens(text),
        });
      resolved.set(part, {
        type: "text",
        text: `[Content of the attached file ${quotedName(part)}]\n${text}`,
      });
    });
  return {
    messages: replaceFileParts(messages, (part) => resolved.get(part) ?? part),
    sentTexts,
  };
}

/**
 * `messages` with a note in place of each file whose upload was deleted since
 * the turn began, so the turn's next model call is not sent a dead link.
 */
export function noteDeletedUploads(
  messages: ModelMessage[],
  deletedKeys: ReadonlySet<string>,
): ModelMessage[] {
  if (deletedKeys.size === 0) return messages;
  return replaceFileParts(messages, (part) => {
    const [, , owner, name] =
      UPLOAD_PATH.exec(fileUrlOf(part)?.pathname ?? "") ?? [];
    return deletedKeys.has(`${S3_PREFIX_TMP}/${owner}/${name}`)
      ? unreadNote(part, "gone")
      : part;
  });
}

/**
 * The AI SDK's download hook for a turn: the provider fetches the images and
 * PDFs, and this server downloads nothing a message names.
 */
export const refuseDownloads: Experimental_DownloadFunction = async (
  requested,
) =>
  requested.map(({ isUrlSupportedByModel }) => {
    if (!isUrlSupportedByModel) throw unreadFileRefusal(foreignFileError());
    return null;
  });
