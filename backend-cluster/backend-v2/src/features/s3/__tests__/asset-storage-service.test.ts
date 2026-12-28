import { CopyObjectCommand, S3Client } from "@aws-sdk/client-s3";
import {
  AssetStorageService,
  S3_PREFIX_TMP,
  S3_PREFIX_ASSETS,
} from "../service/asset-storage-service";
import type { AssetS3Config } from "@/config/config";
import * as S3Presigner from "@aws-sdk/s3-request-presigner";
import {
  BadUserInputError,
  ConfigurationError,
  NotFoundError,
} from "@/shared/errors";
import type { Identity } from "@/server/api/identity";
import {
  AuthorizationService,
  TEMP_ASSET_NOT_FOUND_HINT,
} from "@/server/api/authorization";

// Mock AWS SDK
jest.mock("@aws-sdk/client-s3");
jest.mock("@aws-sdk/s3-request-presigner");

jest.mock("nanoid", () => ({
  nanoid: jest.fn(() => "testnanoi"),
}));

describe("AssetStorageService", () => {
  let mockConfig: AssetS3Config;
  let s3Service: AssetStorageService;
  const identity = (userId = "user123"): Identity => ({
    userId,
    method: "session",
    scopes: new Set(),
  });

  beforeEach(() => {
    mockConfig = {
      region: "us-east-1",
      bucket: "test-bucket",
      accessKeyId: "test-key",
      secretAccessKey: "test-secret",
      endpoint: "",
      uploadUrlExpiration: 300,
      downloadUrlExpiration: 600,
    };

    // Mock getSignedUrl to return a fake presigned URL
    jest
      .spyOn(S3Presigner, "getSignedUrl")
      .mockResolvedValue(
        "https://s3.amazonaws.com/test-bucket/test-key?signature=abc123",
      );

    s3Service = new AssetStorageService(
      mockConfig,
      new AuthorizationService({
        check: async ({ user, object }) => {
          if (object.startsWith("user:")) return user === object;
          if (!object.startsWith("temp_asset:")) return false;
          const key = object.slice("temp_asset:".length);
          const prefix = `tmp/${user.slice("user:".length)}/`;
          return key.startsWith(prefix) && key.length > prefix.length;
        },
      }),
      { tempAssetMaxBytes: 20 * 1024 * 1024 },
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe("generateUploadUrl", () => {
    it("should generate presigned upload URL bound to the uploader", async () => {
      const result = await s3Service.generateUploadUrl(identity(), {
        filename: "receipt.pdf",
        mimeType: "application/pdf",
      });

      expect(result).toMatchObject({
        uploadUrl: expect.stringContaining(
          "https://s3.amazonaws.com/test-bucket",
        ),
        expiresIn: 300,
        objectKey: expect.stringMatching(
          /^tmp\/user123\/\d{4}-\d{2}-\d{2}-testnanoi\.pdf$/,
        ),
      });
    });

    it("should generate upload URL without filename (no extension)", async () => {
      const result = await s3Service.generateUploadUrl(identity(), {
        filename: undefined,
      });

      expect(result).toMatchObject({
        uploadUrl: expect.stringContaining(
          "https://s3.amazonaws.com/test-bucket",
        ),
        expiresIn: 300,
        objectKey: expect.stringMatching(
          /^tmp\/user123\/\d{4}-\d{2}-\d{2}-testnanoi$/,
        ),
      });
    });

    it("should reject an ownerId that could break out of its path segment", async () => {
      await expect(
        s3Service.generateUploadUrl(identity("user/123"), {}),
      ).rejects.toThrow(BadUserInputError);
      await expect(
        s3Service.generateUploadUrl(identity(""), {}),
      ).rejects.toThrow();
      await expect(
        s3Service.generateUploadUrl(identity("../escape"), {}),
      ).rejects.toThrow(BadUserInputError);
    });

    it.each([
      "application/pdf",
      "image/jpeg",
      "image/svg+xml",
      "text/csv; charset=utf-8",
      'text/plain; charset="utf-8"',
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ])("should accept valid mimeType %j", async (mimeType) => {
      const result = await s3Service.generateUploadUrl(identity(), {
        filename: "receipt.pdf",
        mimeType,
      });

      expect(result.uploadHeaders).toEqual({ "Content-Type": mimeType });
    });

    it("should treat empty mimeType as omitted", async () => {
      const result = await s3Service.generateUploadUrl(identity(), {
        filename: "receipt.pdf",
        mimeType: "",
      });

      expect(result.uploadHeaders).toBeUndefined();
      expect(S3Presigner.getSignedUrl).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        { expiresIn: 300 },
      );
    });

    it.each([
      ["CRLF header injection", "application/pdf\r\nX-Bad: 1"],
      ["trailing LF", "application/pdf\n"],
      ["NUL byte", "image/jpeg\x00"],
      ["tab control character", "text/csv\t"],
      ["whitespace-only", "   "],
      ["leading space", " application/pdf"],
      ["trailing space", "application/pdf "],
      ["non-MIME text", "not-a-mime"],
      ["missing subtype", "application/"],
      ["missing type", "/pdf"],
      ["wildcard subtype", "image/*"],
      ["dangling parameter separator", "text/csv; "],
      ["malformed parameter", "text/csv; badparam"],
      ["overlong media type", `text/plain; ${"a=b; ".repeat(60)}c=d`],
    ])(
      "should reject invalid mimeType (%s) before signing",
      async (_label, mimeType) => {
        const presign = jest.spyOn(S3Presigner, "getSignedUrl");
        const error = await s3Service
          .generateUploadUrl(identity(), { filename: "receipt.pdf", mimeType })
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadUserInputError);
        expect(error).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "mimeType" },
        });
        expect(presign).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["My Receipt 2026.pdf", ".pdf"],
      ["发票.JPEG", ".JPEG"],
      ["statement.xlsx", ".xlsx"],
      ["archive.tar.gz", ".gz"],
      ["receipt", ""],
      ["../../etc/passwd", ""],
      [".env", ""],
      ["", ""],
    ])(
      "should accept valid filename %j with derived extension %j",
      async (filename, expectedExt) => {
        const result = await s3Service.generateUploadUrl(identity(), {
          filename,
        });

        expect(result.objectKey).toMatch(
          new RegExp(
            `^tmp/user123/\\d{4}-\\d{2}-\\d{2}-testnanoi${expectedExt.replace(".", "\\.")}$`,
          ),
        );
      },
    );

    it.each([
      ["newline in extension", "receipt.pdf\nX-Inject: 1"],
      ["CR in basename", "receipt\r.pdf"],
      ["NUL in basename", "receipt\x00.pdf"],
      ["LF without extension", "no-ext\n"],
      ["trailing space in extension", "receipt.pdf "],
      ["fragment in extension", "receipt.pdf#frag"],
      ["query in extension", "receipt.pdf?a=1"],
      ["percent in extension", "receipt.pdf%20"],
      ["trailing dot", "receipt."],
      ["17-char extension", `a.${"x".repeat(17)}`],
      ["overlong >1024-byte extension", `a.${"x".repeat(1200)}`],
    ])(
      "should reject invalid filename (%s) before signing",
      async (_label, filename) => {
        const presign = jest.spyOn(S3Presigner, "getSignedUrl");
        const error = await s3Service
          .generateUploadUrl(identity(), { filename })
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadUserInputError);
        expect(error).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "filename" },
        });
        expect(presign).not.toHaveBeenCalled();
      },
    );
  });

  describe("copyTempToPermanent", () => {
    it("should copy tmp object to assets prefix WITHOUT deleting the source", async () => {
      jest.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);

      const result = await s3Service.copyTempToPermanent({
        objectKey: "tmp/user123/2026-03-30-testnanoi.pdf",
      });

      expect(result).toEqual({
        objectKey: `${S3_PREFIX_ASSETS}/2026-03-30-testnanoi.pdf`,
        filename: "2026-03-30-testnanoi.pdf",
      });
      // Copy only — the source delete is a separate, later step (deleteTempAsset)
      // so a failed dependent write leaves the source intact and retryable.
      expect(S3Client.prototype.send).toHaveBeenCalledTimes(1);
    });

    it("should strip the owner segment from the permanent key and filename", async () => {
      jest.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);

      const result = await s3Service.copyTempToPermanent({
        objectKey: "tmp/user123/2026-03-30-testnanoi.pdf",
        scope: "repo_42",
      });

      expect(result).toEqual({
        objectKey: `${S3_PREFIX_ASSETS}/repo_42/2026-03-30-testnanoi.pdf`,
        filename: "2026-03-30-testnanoi.pdf",
      });
    });

    it("should place file under scope sub-directory when scope is provided", async () => {
      jest.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);

      const result = await s3Service.copyTempToPermanent({
        objectKey: "tmp/2026-03-30-testnanoi.pdf",
        scope: "user123",
      });

      expect(result).toEqual({
        objectKey: `${S3_PREFIX_ASSETS}/user123/2026-03-30-testnanoi.pdf`,
        filename: "2026-03-30-testnanoi.pdf",
      });
    });

    it("should throw BadUserInputError for non-tmp objectKey", async () => {
      await expect(
        s3Service.copyTempToPermanent({ objectKey: "assets/user123/file.pdf" }),
      ).rejects.toThrow(BadUserInputError);
    });

    // w41 [8]: S3 reads the copy source URL-encoded, so each key segment is
    // encoded and a character in one cannot act as a separator or query.
    it("sends the copy source encoded per key segment", async () => {
      jest.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);

      for (const objectKey of [
        "tmp/user123/2026-03-30-testnanoi.pdf",
        "tmp/user123/a b%2F#?+.pdf",
      ]) {
        await s3Service.copyTempToPermanent({ objectKey });
      }

      expect(
        jest
          .mocked(CopyObjectCommand)
          .mock.calls.map(([input]) => [input.Bucket, input.CopySource]),
      ).toEqual([
        ["test-bucket", "test-bucket/tmp/user123/2026-03-30-testnanoi.pdf"],
        ["test-bucket", "test-bucket/tmp/user123/a%20b%252F%23%3F%2B.pdf"],
      ]);
    });

    it("should throw BadUserInputError for scope with path traversal", async () => {
      await expect(
        s3Service.copyTempToPermanent({
          objectKey: "tmp/2026-01-01-abc12345",
          scope: "../etc",
        }),
      ).rejects.toThrow(BadUserInputError);
    });

    it("should throw BadUserInputError for scope with slash", async () => {
      await expect(
        s3Service.copyTempToPermanent({
          objectKey: "tmp/2026-01-01-abc12345",
          scope: "a/b",
        }),
      ).rejects.toThrow(BadUserInputError);
    });

    it(`should correctly map ${S3_PREFIX_TMP} prefix to ${S3_PREFIX_ASSETS} prefix`, async () => {
      jest.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);

      const { objectKey } = await s3Service.copyTempToPermanent({
        objectKey: "tmp/2026-01-01-abc12345",
      });

      expect(objectKey).toBe("assets/2026-01-01-abc12345");
    });
  });

  // w1/190: an issued key never uploaded, or one already promoted and deleted,
  // was an unexpected 500 on parse and receipt insert.
  describe("a key that holds no object", () => {
    const s3Error = (name: string, httpStatusCode: number) =>
      Object.assign(new Error(name), {
        name,
        $metadata: { httpStatusCode },
      });

    it.each([
      ["NotFound", 404],
      ["NoSuchKey", 404],
      ["UnknownError", 404],
    ])(
      "answers %s (%i) as the temp-asset NOT_FOUND on read and copy",
      async (name, status) => {
        jest
          .spyOn(S3Client.prototype, "send")
          .mockRejectedValue(s3Error(name, status) as never);
        for (const call of [
          () => s3Service.getObjectMetadata("tmp/user123/a.csv"),
          () =>
            s3Service.copyTempToPermanent({ objectKey: "tmp/user123/a.pdf" }),
        ]) {
          const error = await call().catch((e: unknown) => e);
          expect(error).toBeInstanceOf(NotFoundError);
          expect((error as NotFoundError).message).toBe(
            "Temporary asset not found",
          );
          expect((error as NotFoundError).metadata?.hint).toBe(
            TEMP_ASSET_NOT_FOUND_HINT,
          );
        }
      },
    );

    it("leaves any other storage failure as it was", async () => {
      const outage = s3Error("ServiceUnavailable", 503);
      jest.spyOn(S3Client.prototype, "send").mockRejectedValue(outage as never);
      await expect(
        s3Service.getObjectMetadata("tmp/user123/a.csv"),
      ).rejects.toBe(outage);
      await expect(
        s3Service.copyTempToPermanent({ objectKey: "tmp/user123/a.pdf" }),
      ).rejects.toBe(outage);
    });
  });

  describe("deleteTempAsset", () => {
    it("should delete a tmp object", async () => {
      jest.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);

      await s3Service.deleteTempAsset("tmp/2026-03-30-testnanoi.pdf");

      expect(S3Client.prototype.send).toHaveBeenCalledTimes(1);
    });

    it("should throw BadUserInputError for non-tmp objectKey", async () => {
      await expect(
        s3Service.deleteTempAsset("assets/user123/file.pdf"),
      ).rejects.toThrow(BadUserInputError);
    });
  });

  describe("generateDownloadUrl", () => {
    it("should generate presigned download URL", async () => {
      const objectKey = "assets/repo_42/abc123def456";

      const result = await s3Service.generateDownloadUrl(objectKey);

      expect(result).toEqual({
        downloadUrl: expect.stringContaining(
          "https://s3.amazonaws.com/test-bucket",
        ),
        expiresIn: 600,
      });
    });
  });

  describe("generateTempDownloadUrl", () => {
    it("should presign a temp key owned by the caller", async () => {
      jest
        .spyOn(S3Client.prototype, "send")
        .mockResolvedValue({ ContentLength: 1_024 } as never);
      const result = await s3Service.generateTempDownloadUrl(
        identity(),
        "tmp/user123/2026-01-01-abc.pdf",
      );

      expect(result).toEqual({
        downloadUrl: expect.stringContaining(
          "https://s3.amazonaws.com/test-bucket",
        ),
        expiresIn: 600,
      });
    });

    it("should refuse another tenant's temp key without presigning", async () => {
      const presign = jest.spyOn(S3Presigner, "getSignedUrl");

      await expect(
        s3Service.generateTempDownloadUrl(
          identity(),
          "tmp/other/2026-01-01-abc.pdf",
        ),
      ).rejects.toMatchObject({ category: "NOT_FOUND" });
      expect(presign).not.toHaveBeenCalled();
    });

    it("should refuse permanent-asset keys", async () => {
      await expect(
        s3Service.generateTempDownloadUrl(
          identity(),
          "assets/repo_42/2026-01-01-abc.pdf",
        ),
      ).rejects.toMatchObject({ category: "NOT_FOUND" });
    });
  });

  describe("unconfigured object storage", () => {
    let unconfigured: AssetStorageService;

    beforeEach(() => {
      unconfigured = new AssetStorageService(
        { ...mockConfig, bucket: "", accessKeyId: "", secretAccessKey: "" },
        new AuthorizationService({ check: async () => true }),
        { tempAssetMaxBytes: 20 * 1024 * 1024 },
      );
    });

    it.each([
      [
        "generateUploadUrl",
        () => unconfigured.generateUploadUrl(identity(), {}),
      ],
      [
        "copyTempToPermanent",
        () => unconfigured.copyTempToPermanent({ objectKey: "tmp/a/b.pdf" }),
      ],
      ["deleteTempAsset", () => unconfigured.deleteTempAsset("tmp/a/b.pdf")],
      [
        "generateDownloadUrl",
        () => unconfigured.generateDownloadUrl("assets/a"),
      ],
      [
        "generateTempDownloadUrl",
        () => unconfigured.generateTempDownloadUrl(identity(), "tmp/a/b.pdf"),
      ],
      ["getObjectMetadata", () => unconfigured.getObjectMetadata("assets/a")],
    ])(
      "%s reports missing configuration instead of an SDK error",
      async (_name, invoke) => {
        const presign = jest.spyOn(S3Presigner, "getSignedUrl");
        const send = jest.spyOn(S3Client.prototype, "send");
        await expect(invoke()).rejects.toMatchObject({
          name: "ConfigurationError",
          category: "CONFIGURATION_ERROR",
          message: "Object storage is not configured on this deployment",
          metadata: {
            hint: expect.stringContaining("TEMP_ASSETS_AWS_S3_BUCKET"),
          },
        });
        expect(presign).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
      },
    );

    it("names the .env.example variables that provide the configuration", async () => {
      const error = await unconfigured
        .generateDownloadUrl("assets/a")
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConfigurationError);
      const hint = (error as ConfigurationError).metadata?.hint;
      expect(hint).toContain("TEMP_ASSETS_AWS_S3_ACCESS_KEY_ID");
      expect(hint).toContain("TEMP_ASSETS_AWS_S3_SECRET_ACCESS_KEY");
      expect(hint).toContain(".env.example");
    });
  });
});
