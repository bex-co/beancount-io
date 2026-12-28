import { HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { AssetStorageService } from "../service/asset-storage-service";
import { AuthorizationService } from "@/server/api/authorization";
import type { AssetS3Config } from "@/config/config";
import type { Identity } from "@/server/api/identity";

/**
 * w41 [6], through the real AWS presigner (offline: signing needs no
 * network; the one HEAD a key without an extension needs is answered by a
 * stubbed transport). A download URL a person opens is served with a type
 * from the preview list, or as an attachment, never with an arbitrary type
 * the uploader stored; paths that read the bytes themselves keep the stored
 * type.
 */
const config: AssetS3Config = {
  region: "us-east-1",
  bucket: "test-bucket",
  accessKeyId: "test-access-key",
  secretAccessKey: "test-secret",
  endpoint: "https://s3.example.test",
  uploadUrlExpiration: 300,
  downloadUrlExpiration: 600,
};
const identity: Identity = {
  userId: "usr_1",
  method: "session",
  scopes: new Set(),
};
const service = () =>
  new AssetStorageService(
    config,
    new AuthorizationService({ check: async () => true }),
    { tempAssetMaxBytes: 20 * 1024 * 1024 },
  );

const notFound = Object.assign(new Error("not found"), {
  name: "NotFound",
  $metadata: { httpStatusCode: 404 },
});
let send: jest.SpyInstance;
beforeEach(() => {
  send = jest
    .spyOn(S3Client.prototype, "send")
    .mockRejectedValue(notFound as never);
});
afterEach(() => {
  jest.restoreAllMocks();
});
const stored = (contentType: string | undefined) =>
  send.mockResolvedValue({ ContentType: contentType } as never);
const heads = () =>
  send.mock.calls.map(([command]) => {
    expect(command).toBeInstanceOf(HeadObjectCommand);
    return (command as HeadObjectCommand).input.Key;
  });

function overrides(downloadUrl: string) {
  const query = new URL(downloadUrl).searchParams;
  return {
    type: query.get("response-content-type"),
    disposition: query.get("response-content-disposition"),
  };
}

async function viewed(objectKey: string) {
  const { downloadUrl } = await service().generateDownloadUrl(objectKey, {
    view: true,
  });
  return overrides(downloadUrl);
}

describe("a key with an extension is served by its extension alone", () => {
  it.each([
    ["assets/repo_42/receipt.pdf", "application/pdf"],
    ["assets/repo_42/scan.png", "image/png"],
    ["assets/repo_42/photo.JPG", "image/jpeg"],
    ["assets/repo_42/photo.heic", "image/heic"],
    ["assets/repo_42/scan.tiff", "image/tiff"],
    ["assets/repo_42/statement.csv", "text/plain"],
    ["assets/repo_42/statement.txt", "text/plain"],
    ["tmp/usr_1/2026-12-21-abcdefgh.pdf", "application/pdf"],
  ])("serves %s inline as %s without a HEAD", async (objectKey, type) => {
    stored("text/html");
    expect(await viewed(objectKey)).toEqual({ type, disposition: null });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["assets/repo_42/e-receipt.html", 'attachment; filename="e-receipt.html"'],
    ["assets/repo_42/E-RECEIPT.HTM", 'attachment; filename="E-RECEIPT.HTM"'],
    ["assets/repo_42/logo.svg", 'attachment; filename="logo.svg"'],
    ["assets/repo_42/feed.xml", 'attachment; filename="feed.xml"'],
    ["assets/repo_42/page.xhtml", 'attachment; filename="page.xhtml"'],
    ["assets/repo_42/app.js", 'attachment; filename="app.js"'],
    ["assets/repo_42/mail.eml", 'attachment; filename="mail.eml"'],
  ])(
    "serves %s as an octet-stream attachment, whatever its stored type, without a HEAD",
    async (objectKey, disposition) => {
      stored("image/jpeg");
      expect(await viewed(objectKey)).toEqual({
        type: "application/octet-stream",
        disposition,
      });
      expect(send).not.toHaveBeenCalled();
    },
  );
});

describe("a key without an extension is served by its stored type", () => {
  const objectKey = "assets/repo_42/2026/receipt";
  const attachment = {
    type: "application/octet-stream",
    disposition: 'attachment; filename="receipt"',
  };

  it.each([
    ["image/jpeg", "image/jpeg"],
    ["Image/JPEG; charset=binary", "image/jpeg"],
    ["image/jpg", "image/jpeg"],
    ["image/png", "image/png"],
    ["image/bmp", "image/bmp"],
    ["image/tiff", "image/tiff"],
    ["application/pdf", "application/pdf"],
    ["text/plain; charset=windows-1252", "text/plain"],
    ["text/csv", "text/plain"],
  ])("serves one stored as %s inline as %s", async (storedType, type) => {
    stored(storedType);
    expect(await viewed(objectKey)).toEqual({ type, disposition: null });
    expect(heads()).toEqual([objectKey]);
  });

  it.each([
    "text/html",
    "Text/HTML; charset=utf-8",
    "image/svg+xml",
    "text/xml",
    "application/xhtml+xml",
    "text/javascript",
    "message/rfc822",
    "binary/octet-stream",
    "not a type",
    undefined,
  ])("serves one stored as %s as an attachment", async (storedType) => {
    stored(storedType);
    expect(await viewed(objectKey)).toEqual(attachment);
    expect(heads()).toEqual([objectKey]);
  });

  it.each([
    ["a missing object", notFound],
    ["a storage failure", new Error("connection reset")],
  ])("serves it as an attachment after %s", async (_label, failure) => {
    send.mockRejectedValue(failure as never);
    expect(await viewed(objectKey)).toEqual(attachment);
    expect(heads()).toEqual([objectKey]);
  });

  it("presigns a temporary asset download by its stored type", async () => {
    stored("image/png");
    const key = "tmp/usr_1/2026-12-21-abcdefgh";
    const { downloadUrl } = await service().generateTempDownloadUrl(
      identity,
      key,
    );
    expect(overrides(downloadUrl)).toEqual({
      type: "image/png",
      disposition: null,
    });
    expect(heads()).toEqual([key]);
  });
});

it.each([
  [
    'assets/repo_42/a"b\\c.svg',
    `attachment; filename="abc.svg"; filename*=UTF-8''a%22b%5Cc.svg`,
  ],
  [
    "assets/repo_42/レシート.svg",
    `attachment; filename="____.svg"; filename*=UTF-8''%E3%83%AC%E3%82%B7%E3%83%BC%E3%83%88.svg`,
  ],
  ["assets/repo_42/it's (1)*.xml", `attachment; filename="it's (1)*.xml"`],
  [
    "assets/repo_42/café's.xml",
    `attachment; filename="caf_'s.xml"; filename*=UTF-8''caf%C3%A9%27s.xml`,
  ],
])("names %s safely in the attachment header", async (objectKey, header) => {
  const { disposition } = await viewed(objectKey);
  expect(disposition).toBe(header);
  expect(disposition).toMatch(/^[\x20-\x7e]+$/);
});

it("leaves the stored type in place, with no HEAD, for a URL presigned without view", async () => {
  for (const objectKey of [
    "assets/repo_42/receipt.pdf",
    "assets/repo_42/receipt",
  ]) {
    const { downloadUrl } = await service().generateDownloadUrl(objectKey);
    const keys = [...new URL(downloadUrl).searchParams.keys()];
    expect(keys.filter((k) => k.startsWith("response-"))).toEqual([]);
  }
  expect(send).not.toHaveBeenCalled();
});

it("presigns a temporary asset download with view, after the one HEAD its size check needs", async () => {
  stored("image/png");
  const key = "tmp/usr_1/2026-12-21-abcdefgh.svg";
  const { downloadUrl } = await service().generateTempDownloadUrl(
    identity,
    key,
  );
  expect(overrides(downloadUrl)).toEqual({
    type: "application/octet-stream",
    disposition: 'attachment; filename="2026-12-21-abcdefgh.svg"',
  });
  expect(heads()).toEqual([key]);
});

it("gives up on a store that never answers a temporary asset's HEAD", async () => {
  jest.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  send.mockImplementation(
    (_command, { abortSignal }: { abortSignal?: AbortSignal }) =>
      abortSignal?.aborted
        ? Promise.reject(abortSignal.reason)
        : new Promise(() => {}),
  );
  await expect(
    service().generateTempDownloadUrl(
      identity,
      "tmp/usr_1/2026-12-21-abcdefgh.pdf",
    ),
  ).rejects.toMatchObject({ category: "SERVICE_UNAVAILABLE" });
});
