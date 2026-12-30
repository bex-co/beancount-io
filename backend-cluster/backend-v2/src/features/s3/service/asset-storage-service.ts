import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { extname } from "path";
import { nanoid } from "nanoid";
import type { AppConfig, AssetS3Config } from "@/config/config";
import {
  BadUserInputError,
  ConfigurationError,
  DomainError,
  InternalServerError,
  NotFoundError,
  ServiceUnavailableError,
} from "@/shared/errors";
import {
  assertTempAssetKey,
  promotedAssetFilename,
  S3_PREFIX_TMP,
  SAFE_EXTENSION_RE,
  TEMP_ASSET_OWNER_RE,
} from "@/features/s3/temp-asset-key";
import { viewResponseOverrides } from "@/features/s3/asset-view-response";
import type { DeletedLedger } from "@/features/s3/data/receipt-cleanup-model";
import {
  assertTempAssetSize,
  tempAssetTooLargeError,
} from "@/features/s3/temp-asset-size";
import { logger } from "@/shared/logger";
import { isMediaType } from "@/shared/media-type";
import type { Identity } from "@/server/api/identity";
import {
  AUTHORIZATION_ACTIONS,
  TEMP_ASSET_NOT_FOUND_HINT,
  tempAssetResource,
  type IAuthorizationService,
  userResource,
} from "@/server/api/authorization";

export { S3_PREFIX_TMP } from "@/features/s3/temp-asset-key";

const storageLogger = logger.child({ module: "asset-storage" });

/**
 * A key that holds no object — issued but never uploaded, or already promoted
 * and deleted — is the caller's to fix, not a server fault (w1/190). S3 says
 * `NotFound` on a HEAD and `NoSuchKey` on a copy or GET; S3-compatible stores
 * agree on the 404. It reads as the concealed temp-asset miss authorization
 * already gives a foreign or unknown key, hint included.
 */
function refuseMissingObject(error: unknown): never {
  const name = error instanceof Error ? error.name : undefined;
  if (
    name === "NotFound" ||
    name === "NoSuchKey" ||
    storageStatusOf(error) === 404
  )
    throw missingObjectError();
  throw error;
}

function missingObjectError(): NotFoundError {
  return new NotFoundError(
    "Temporary asset",
    undefined,
    TEMP_ASSET_NOT_FOUND_HINT,
  );
}

/** The HTTP status storage refused a request with, when it answered one. */
function storageStatusOf(error: unknown): number | undefined {
  return (error as { $metadata?: { httpStatusCode?: number } })?.$metadata
    ?.httpStatusCode;
}

/** How long storage may take to answer the HEAD before a temporary download. */
const TEMP_HEAD_TIMEOUT_MS = 10_000;

/**
 * Why a temporary download is not signed when its HEAD fails. S3 answers 403
 * for a missing object when the credentials may not list the bucket, and the
 * link would be signed with those same credentials, so a 403 counts as
 * missing. Any other failure of the store, or no answer in time, is a 503:
 * the next try may succeed.
 */
function refuseUnreadTempAsset(error: unknown): never {
  if (error instanceof DomainError) throw error;
  if (storageStatusOf(error) === 403) throw missingObjectError();
  storageLogger.warn("Failed to check a temporary asset before signing it", {
    error,
  });
  throw new ServiceUnavailableError("File storage");
}
export const S3_PREFIX_ASSETS = "assets";

/** How long storage may take to answer one call of a clean-up. */
const CLEANUP_CALL_TIMEOUT_MS = 30_000;
/** How long removing an account's uploads may take: its owner is waiting. */
const TEMP_CLEANUP_TIMEOUT_MS = 10_000;
/** A receipt inserted while its ledger was being deleted lands this late at most. */
const LATE_RECEIPT_MS = 60 * 60 * 1000;

const MAX_MIME_TYPE_LENGTH = 255;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

function validateMimeType(mimeType: string | undefined): string | undefined {
  if (mimeType === undefined || mimeType === "") return undefined;
  if (
    hasControlChars(mimeType) ||
    mimeType.length > MAX_MIME_TYPE_LENGTH ||
    !isMediaType(mimeType)
  ) {
    throw new BadUserInputError(
      "mimeType must be a valid media type (type/subtype) without control characters",
      "mimeType",
      "Pass an RFC 6838 media type such as `application/pdf`, `image/jpeg`, or `text/csv`, or omit `mimeType`.",
    );
  }
  return mimeType;
}

function extractSafeExtension(filename: string | undefined): string {
  if (filename === undefined || filename === "") return "";
  if (hasControlChars(filename)) {
    throw new BadUserInputError(
      "filename must not contain control characters",
      "filename",
      "Pass a plain filename such as `receipt.pdf` without control characters, or omit `filename`.",
    );
  }
  const ext = extname(filename);
  if (ext !== "" && !SAFE_EXTENSION_RE.test(ext)) {
    throw new BadUserInputError(
      "filename extension must be 1 to 16 ASCII letters or digits",
      "filename",
      "Use a simple file extension such as `.pdf`, `.jpg`, or `.csv`, or omit `filename`.",
    );
  }
  return ext;
}

/** Build the S3 object key for a ledger repo asset: assets/repo_{repoId}/{filename} */
export function buildLedgerRepoAssetKey(
  repoId: number,
  filename: string,
): string {
  return `${S3_PREFIX_ASSETS}/repo_${repoId}/${filename}`;
}

/**
 * AssetStorageService - Object-storage gateway for assets in S3.
 *
 * Accepts an AssetS3Config directly, allowing the same class to be used
 * for both temporary and permanent S3 buckets.
 */
export type CopyTempToPermanentInput = {
  objectKey: string;
  /** Optional sub-directory inserted between assets/ and the filename. */
  scope?: string;
  /**
   * The upload as the caller checked it: its ETag from
   * {@link IAssetStorageService.getObjectMetadata} and the size cap it passed.
   * The copy is made only while the source still carries that ETag, so an
   * upload replaced after the check is refused (412) and nothing is promoted.
   * A store that ignores the condition copies whatever is there, so a copy
   * that comes back with another ETag is read back and, over `maxBytes`,
   * deleted and refused. A differing ETag alone is not refused: a store that
   * encrypts each object under its own key gives the copy a new one.
   */
  checked?: { etag?: string; maxBytes: number };
};

export type CopyTempToPermanentOutput = {
  /** The new permanent object key under assets/. */
  objectKey: string;
  /** The filename portion (the path relative to the tmp/ prefix). */
  filename: string;
};

export type GenerateUploadUrlInput = {
  filename?: string;
  mimeType?: string;
};

export type GenerateUploadUrlOutput = {
  uploadUrl: string;
  objectKey: string;
  expiresIn: number;
  /** Headers the PUT must send: the declared `mimeType`, which is signed. */
  uploadHeaders?: { "Content-Type": string };
};

export type AssetCleanupResult = {
  deleted: number;
  /** Kept: written outside the ledger's lifetime, or at an unknown time. */
  skipped: number;
  /** Storage answered a list or a delete with 403, and the rest stays. */
  refused: boolean;
};

export interface IAssetStorageService {
  /** Whether this deployment names a bucket and a key for it. */
  isConfigured(): boolean;
  /**
   * Delete the receipts stored for one deleted ledger, permanently. Only the
   * scheduled clean-up calls this, once Gitea has reported the ledger gone
   * for a week.
   *
   * Repository IDs can be used again (a restored or rebuilt Gitea), so only
   * an object written between the ledger's creation and an hour after its
   * deletion was recorded is its own; any other is kept.
   */
  deleteLedgerAssets(ledger: DeletedLedger): Promise<AssetCleanupResult>;
  /** Delete every temporary object `userId` uploaded, within ten seconds. */
  deleteTempAssetsOf(userId: string): Promise<AssetCleanupResult>;
  generateUploadUrl(
    identity: Identity,
    params: GenerateUploadUrlInput,
  ): Promise<GenerateUploadUrlOutput>;
  /**
   * Copy a temporary object to permanent storage. Idempotent: re-running with
   * the same input overwrites the destination. Does NOT delete the source —
   * call {@link deleteTempAsset} only after the dependent write has committed.
   */
  copyTempToPermanent(
    params: CopyTempToPermanentInput,
  ): Promise<CopyTempToPermanentOutput>;
  /** Delete a temporary object (must live under the tmp/ prefix). */
  deleteTempAsset(objectKey: string): Promise<void>;
  /**
   * Presign a GET for `objectKey`. With `view`, the URL is handed to a person
   * or client to open: it is served with the type its extension names, or,
   * for a key without one, its stored type read with one HEAD, when that type
   * is on the preview list, and otherwise as an attachment
   * ({@link viewResponseOverrides}). Without it, the stored type is served,
   * for server paths that read the bytes themselves.
   */
  generateDownloadUrl(
    objectKey: string,
    options?: { view?: boolean },
  ): Promise<{
    downloadUrl: string;
    expiresIn: number;
  }>;
  /**
   * Presign a GET for a temporary asset after verifying the caller owns it.
   * The only presign path that accepts a caller-supplied key without a
   * ledger-authorization seam in front of it, so ownership is checked here.
   * The URL is for opening, so it is presigned with `view`.
   *
   * One HEAD comes first: a missing object is the concealed temp-asset miss,
   * one over `tempAssetMaxBytes`, which no reader here takes, is refused, and
   * a store that fails is a 503. As in `assertTempAssetSize`, this checks the
   * object as it is now; the upload URL can replace it until it expires.
   */
  generateTempDownloadUrl(
    identity: Identity,
    objectKey: string,
  ): Promise<{
    downloadUrl: string;
    expiresIn: number;
  }>;
  getObjectMetadata(objectKey: string): Promise<{
    contentType?: string;
    contentLength?: number;
    lastModified?: Date;
    /** Names this version of the object, for `checked` on a copy. */
    etag?: string;
  }>;
}

export class AssetStorageService implements IAssetStorageService {
  private s3Client: S3Client;

  constructor(
    private config: AssetS3Config,
    private readonly authorization: IAuthorizationService,
    private readonly limits: Pick<AppConfig, "tempAssetMaxBytes">,
  ) {
    this.s3Client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      // The SDK's default checksum put the CRC32 of an empty body into every
      // presigned upload URL: Wasabi ignores it, AWS S3 would reject every
      // non-empty upload (w1/231).
      requestChecksumCalculation: "WHEN_REQUIRED",
    });
  }

  isConfigured(): boolean {
    const { bucket, accessKeyId, secretAccessKey } = this.config;
    return Boolean(bucket && accessKeyId && secretAccessKey);
  }

  /**
   * Refuse before the AWS SDK can fail with its own internals (w2/m26): an
   * empty bucket reaches the client as "No value provided for input HTTP
   * label: Bucket.", which no agent or operator can act on. Every public
   * method calls this first, so uploads, downloads, copies, deletes, and
   * metadata reads all report the missing deployment configuration instead.
   */
  private assertConfigured(): void {
    if (!this.isConfigured()) {
      throw new ConfigurationError(
        "Object storage is not configured on this deployment",
        "Set TEMP_ASSETS_AWS_S3_BUCKET, TEMP_ASSETS_AWS_S3_ACCESS_KEY_ID, and TEMP_ASSETS_AWS_S3_SECRET_ACCESS_KEY (see .env.example)",
      );
    }
  }

  /**
   * Generate presigned upload URL
   *
   * Generates a unique objectKey bound to the uploader under the tmp/ prefix:
   * tmp/{ownerId}/{year}-{month}-{day}-{nanoid(8)}{.ext}, built from the parts
   * of the shape ownership accepts (`temp-asset-key.ts`), so every key it
   * issues stays usable.
   *
   * @param params - Optional filename and mimeType; ownership comes from identity
   * @returns Presigned upload URL, generated objectKey, and expiry
   */
  async generateUploadUrl(
    identity: Identity,
    params: GenerateUploadUrlInput,
  ): Promise<GenerateUploadUrlOutput> {
    this.assertConfigured();
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.TEMP_ASSET_UPLOAD_CREATE,
      resource: userResource(identity.userId),
    });
    const ownerId = identity.userId;
    if (!TEMP_ASSET_OWNER_RE.test(ownerId)) {
      throw new BadUserInputError("ownerId must be a single path segment");
    }

    const ext = extractSafeExtension(params.filename);
    const contentType = validateMimeType(params.mimeType);
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    const objectKey = `${S3_PREFIX_TMP}/${ownerId}/${year}-${month}-${day}-${nanoid(8)}${ext}`;

    const command = new PutObjectCommand({
      Bucket: this.config.bucket,
      Key: objectKey,
      ContentType: contentType,
    });

    // A declared type is signed, so the PUT must send it: unsigned, a client
    // that sent none stored `binary/octet-stream` and the parser refused the
    // file, and one that sent another type stored that one (w1/231).
    const uploadUrl = await getSignedUrl(this.s3Client, command, {
      expiresIn: this.config.uploadUrlExpiration,
      ...(contentType && { signableHeaders: new Set(["content-type"]) }),
    });

    return {
      uploadUrl,
      objectKey,
      expiresIn: this.config.uploadUrlExpiration,
      ...(contentType && {
        uploadHeaders: { "Content-Type": contentType },
      }),
    };
  }

  /**
   * Copy a temporary object to permanent storage.
   *
   * Copies from tmp/{path} to assets/{scope}/{path} (scope is optional). This is
   * idempotent — re-running overwrites the destination — and does NOT delete the
   * source. Callers must invoke {@link deleteTempAsset} only after the dependent
   * write (e.g. a ledger entry) has committed, so a failure leaves the source
   * intact and the whole operation safely retryable.
   *
   * @param objectKey - Must start with "tmp/"
   * @param scope - Optional sub-directory; must contain only alphanumeric, hyphen, or underscore characters
   * @param checked - Copy only the object the caller checked
   * @returns The new permanent objectKey under assets/ and its filename
   */
  async copyTempToPermanent(
    params: CopyTempToPermanentInput,
  ): Promise<CopyTempToPermanentOutput> {
    this.assertConfigured();
    const { objectKey, scope, checked } = params;

    if (!objectKey.startsWith(`${S3_PREFIX_TMP}/`)) {
      throw new BadUserInputError(
        `objectKey must start with "${S3_PREFIX_TMP}/"`,
      );
    }

    if (scope !== undefined && !/^[a-zA-Z0-9_-]+$/.test(scope)) {
      throw new BadUserInputError(
        `scope must contain only alphanumeric, hyphen, or underscore characters`,
      );
    }

    // Temp keys embed the uploader as their first segment
    // (tmp/{ownerId}/{filename}), which the permanent name drops.
    const filename = promotedAssetFilename(objectKey);
    const newObjectKey = scope
      ? `${S3_PREFIX_ASSETS}/${scope}/${filename}`
      : `${S3_PREFIX_ASSETS}/${filename}`;

    const copied = await this.s3Client
      .send(
        new CopyObjectCommand({
          Bucket: this.config.bucket,
          // Encoded per segment, as S3 reads it: the source names exactly
          // the one object, never a path or query a store could reinterpret.
          CopySource: `${this.config.bucket}/${objectKey
            .split("/")
            .map(encodeURIComponent)
            .join("/")}`,
          Key: newObjectKey,
          ...(checked?.etag && { CopySourceIfMatch: checked.etag }),
        }),
      )
      .catch(refuseMissingObject);

    const copiedEtag = copied.CopyObjectResult?.ETag;
    if (checked && (copiedEtag === undefined || copiedEtag !== checked.etag)) {
      await this.refuseCopyOverCap(newObjectKey, checked.maxBytes);
    }

    return {
      objectKey: newObjectKey,
      filename,
    };
  }

  /**
   * Delete a promoted copy over `maxBytes` and refuse it: a store that
   * ignored the copy's condition promoted an upload replaced after its check.
   */
  private async refuseCopyOverCap(
    objectKey: string,
    maxBytes: number,
  ): Promise<void> {
    const { contentLength } = await this.getObjectMetadata(objectKey);
    if (contentLength === undefined || contentLength <= maxBytes) return;
    await this.s3Client.send(
      new DeleteObjectCommand({ Bucket: this.config.bucket, Key: objectKey }),
    );
    throw tempAssetTooLargeError("objectKey", maxBytes);
  }

  /**
   * Delete a temporary object. Intended to be called after the copy has been
   * promoted and the dependent write has committed, so an earlier failure never
   * destroys a still-needed source object.
   *
   * @param objectKey - Must start with "tmp/"
   */
  async deleteTempAsset(objectKey: string): Promise<void> {
    this.assertConfigured();
    if (!objectKey.startsWith(`${S3_PREFIX_TMP}/`)) {
      throw new BadUserInputError(
        `objectKey must start with "${S3_PREFIX_TMP}/"`,
      );
    }

    await this.s3Client.send(
      new DeleteObjectCommand({
        Bucket: this.config.bucket,
        Key: objectKey,
      }),
    );
  }

  async deleteLedgerAssets({
    ledgerRepoId,
    ledgerCreatedAt,
    recordedAt,
  }: DeletedLedger): Promise<AssetCleanupResult> {
    const from = ledgerCreatedAt.getTime();
    const until = recordedAt.getTime() + LATE_RECEIPT_MS;
    if (Number.isNaN(from) || Number.isNaN(until)) {
      throw new InternalServerError(
        "A ledger's receipts need the valid times it was created and deleted",
      );
    }
    return this.deleteUnder(
      // The trailing slash keeps repo_4 from matching repo_42.
      buildLedgerRepoAssetKey(ledgerRepoId, ""),
      (lastModified) => {
        const written = lastModified?.getTime() ?? NaN;
        return written >= from && written <= until;
      },
      () => AbortSignal.timeout(CLEANUP_CALL_TIMEOUT_MS),
    );
  }

  async deleteTempAssetsOf(userId: string): Promise<AssetCleanupResult> {
    if (!TEMP_ASSET_OWNER_RE.test(userId)) {
      throw new BadUserInputError("userId must be a single path segment");
    }
    const deadline = AbortSignal.timeout(TEMP_CLEANUP_TIMEOUT_MS);
    return this.deleteUnder(
      `${S3_PREFIX_TMP}/${userId}/`,
      () => true,
      () => deadline,
    );
  }

  /**
   * Delete the objects under `prefix` that `isOwn` accepts by when they were
   * written. Everything is listed before anything is deleted, so a store that
   * fails halfway through its list loses nothing, nor does one that repeats a
   * page, whose list would never end. The client has no time limit of its own:
   * `limit` gives each call one.
   */
  private async deleteUnder(
    prefix: string,
    isOwn: (lastModified: Date | undefined) => boolean,
    limit: () => AbortSignal,
  ): Promise<AssetCleanupResult> {
    this.assertConfigured();
    const bucket = { Bucket: this.config.bucket };
    const result = { deleted: 0, skipped: 0, refused: false };
    try {
      const own: string[] = [];
      const pages = new Set<string>();
      let ContinuationToken: string | undefined;
      do {
        const page = await this.s3Client.send(
          new ListObjectsV2Command({
            ...bucket,
            Prefix: prefix,
            ContinuationToken,
          }),
          { abortSignal: limit() },
        );
        for (const { Key, LastModified } of page.Contents ?? []) {
          // The prefix again: a store that ignored it listed the whole bucket.
          if (Key?.startsWith(prefix) && isOwn(LastModified)) own.push(Key);
          else result.skipped += 1;
        }
        ContinuationToken = page.NextContinuationToken;
        if (ContinuationToken) {
          if (pages.has(ContinuationToken)) {
            throw new InternalServerError("Storage repeats a page of its list");
          }
          pages.add(ContinuationToken);
        }
      } while (ContinuationToken);
      for (const Key of own) {
        await this.s3Client.send(new DeleteObjectCommand({ ...bucket, Key }), {
          abortSignal: limit(),
        });
        result.deleted += 1;
      }
    } catch (error) {
      if (storageStatusOf(error) !== 403) throw error;
      result.refused = true;
    }
    return result;
  }

  /**
   * Generate presigned download URL
   *
   * @param objectKey - S3 object key
   * @param options.view - Serve a previewable type or an attachment
   * @returns Presigned download URL
   */
  async generateDownloadUrl(
    objectKey: string,
    options: { view?: boolean } = {},
  ): Promise<{
    downloadUrl: string;
    expiresIn: number;
  }> {
    this.assertConfigured();
    return this.presignDownload(
      objectKey,
      options.view
        ? await viewResponseOverrides(
            objectKey,
            async () => (await this.getObjectMetadata(objectKey)).contentType,
          )
        : {},
    );
  }

  async generateTempDownloadUrl(
    identity: Identity,
    objectKey: string,
  ): Promise<{
    downloadUrl: string;
    expiresIn: number;
  }> {
    assertTempAssetKey(objectKey, "objectKey");
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.TEMP_ASSET_DOWNLOAD_READ,
      resource: tempAssetResource(objectKey),
    });
    const { contentLength, contentType } = await this.getObjectMetadata(
      objectKey,
      AbortSignal.timeout(TEMP_HEAD_TIMEOUT_MS),
    ).catch(refuseUnreadTempAsset);
    assertTempAssetSize(
      contentLength,
      this.limits.tempAssetMaxBytes,
      "objectKey",
    );
    return this.presignDownload(
      objectKey,
      await viewResponseOverrides(objectKey, async () => contentType),
    );
  }

  /**
   * Presign a GET, with the response overrides signed into the URL as
   * `response-content-*`, so the client cannot change them and a type off
   * the preview list is never served.
   */
  private async presignDownload(
    objectKey: string,
    overrides: {
      ResponseContentType?: string;
      ResponseContentDisposition?: string;
    },
  ): Promise<{
    downloadUrl: string;
    expiresIn: number;
  }> {
    const command = new GetObjectCommand({
      Bucket: this.config.bucket,
      Key: objectKey,
      ...overrides,
    });
    const downloadUrl = await getSignedUrl(this.s3Client, command, {
      expiresIn: this.config.downloadUrlExpiration,
    });
    return {
      downloadUrl,
      expiresIn: this.config.downloadUrlExpiration,
    };
  }

  /**
   * Get object metadata including content type
   *
   * @param objectKey - S3 object key
   * @param abortSignal - Ends the wait for storage
   * @returns Object metadata including contentType
   */
  async getObjectMetadata(
    objectKey: string,
    abortSignal?: AbortSignal,
  ): Promise<{
    contentType?: string;
    contentLength?: number;
    lastModified?: Date;
    etag?: string;
  }> {
    this.assertConfigured();
    const command = new HeadObjectCommand({
      Bucket: this.config.bucket,
      Key: objectKey,
    });

    const response = await this.s3Client
      .send(command, { abortSignal })
      .catch(refuseMissingObject);

    return {
      contentType: response.ContentType,
      contentLength: response.ContentLength,
      lastModified: response.LastModified,
      etag: response.ETag,
    };
  }
}
