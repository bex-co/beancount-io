// The minting proof below runs the upload URL with the real nanoid, not the
// suite-wide stand-in, so the keys it checks are the ones production issues.
jest.unmock("nanoid");
import { urlAlphabet } from "nanoid";
import {
  assertTempAssetKey,
  isTempAssetOwnedBy,
  tempAssetKeyExtension,
} from "../temp-asset-key";
import { AssetStorageService } from "../service/asset-storage-service";
import { BadUserInputError } from "@/shared/errors";
import type { AssetS3Config } from "@/config/config";
import type { Identity } from "@/server/api/identity";
import {
  AUTHORIZATION_ACTIONS,
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
  tempAssetResource,
} from "@/server/api/authorization";

// The extension a key keeps is the one the upload URL allowed its filename
// (w31-routine/043), lowercased for a git-stored receipt (w31-routine/431).
describe("tempAssetKeyExtension", () => {
  it.each([
    ["tmp/usr_alice/2026-12-10-r3.heic", ".heic"],
    ["tmp/usr_alice/2026-12-10-r3.PDF", ".pdf"],
    ["tmp/usr_alice/2026-12-10-r3.eml", ".eml"],
    ["tmp/usr_alice/2026-12-10-r3.mp4", ".mp4"],
    ["tmp/usr_alice/2026-12-10-r3.abcdefghijklmnop", ".abcdefghijklmnop"],
  ])("reads %p as %p", (key, extension) => {
    expect(tempAssetKeyExtension(key)).toBe(extension);
  });

  it.each([
    "tmp/usr_alice/2026-12-10-r3",
    "tmp/usr_alice/2026-12-10-r3.",
    "tmp/usr.alice/2026-12-10-r3",
    "tmp/usr_alice/2026-12-10-r3.abcdefghijklmnopq",
    "tmp/usr_alice/2026-12-10-r3.p df",
    'tmp/usr_alice/2026-12-10-r3.pdf"',
  ])("reads no extension from %p", (key) => {
    expect(tempAssetKeyExtension(key)).toBe("");
  });
});

describe("assertTempAssetKey", () => {
  it.each(["", " ", "\t\n"])(
    "refuses the blank key %j, naming the argument",
    (key) => {
      expect(() => assertTempAssetKey(key, "receiptObjectKey")).toThrow(
        BadUserInputError,
      );
      expect(() => assertTempAssetKey(key, "receiptObjectKey")).toThrow(
        /receiptObjectKey must not be empty/,
      );
    },
  );

  it("refuses a value that is not a string at all", () => {
    expect(() =>
      assertTempAssetKey(undefined as unknown as string, "objectKey"),
    ).toThrow(BadUserInputError);
  });

  it("leaves ownership to the authorization check", () => {
    // Shape and ownership are not this function's question: someone else's
    // key passes here and is refused where the relationship is evaluated.
    expect(() =>
      assertTempAssetKey("tmp/usr_other/receipt.pdf", "objectKey"),
    ).not.toThrow();
    expect(isTempAssetOwnedBy("tmp/usr_other/receipt.pdf", "usr_alice")).toBe(
      false,
    );
    expect(() =>
      assertTempAssetKey("tmp/usr_alice/../usr_other/r.pdf", "objectKey"),
    ).not.toThrow();
    expect(
      isTempAssetOwnedBy("tmp/usr_alice/../usr_other/r.pdf", "usr_alice"),
    ).toBe(false);
  });
});

// w41 [8]: a key is its uploader's only in the exact shape the upload URL
// mints, `tmp/{ownerId}/{name}`; any other spelling belongs to no one.
describe("isTempAssetOwnedBy", () => {
  it.each([
    "tmp/usr_alice/2026-12-21-abcdefgh.pdf",
    "tmp/usr_alice/2026-12-21-abcdefgh",
    "tmp/usr_alice/2026-12-21-a_b-C9xZ.PDF",
    `tmp/usr_alice/2026-12-21-abcdefgh.${"x".repeat(16)}`,
    `tmp/usr_alice/2026-12-21-${urlAlphabet}.heic`,
  ])("gives the minted key %j to its uploader", (key) => {
    expect(isTempAssetOwnedBy(key, "usr_alice")).toBe(true);
    expect(isTempAssetOwnedBy(key, "usr_bob")).toBe(false);
  });

  it.each([
    ["a dot-dot segment", "tmp/usr_alice/../usr_bob/2026-12-21-abcdefgh.pdf"],
    [
      "dot-dot segments past the prefix",
      "tmp/usr_alice/../../assets/repo_7/2026-12-01-zzzzzzzz.pdf",
    ],
    ["a dot-dot name", "tmp/usr_alice/.."],
    ["a dot segment", "tmp/usr_alice/./2026-12-21-abcdefgh.pdf"],
    ["a nested name", "tmp/usr_alice/a/b.pdf"],
    ["an empty segment", "tmp/usr_alice//2026-12-21-abcdefgh.pdf"],
    ["a trailing slash", "tmp/usr_alice/2026-12-21-abcdefgh.pdf/"],
    ["no name", "tmp/usr_alice/"],
    [
      "an escaped slash",
      "tmp/usr_alice/..%2Fusr_bob%2F2026-12-21-abcdefgh.pdf",
    ],
    ["an escaped slash in the name", "tmp/usr_alice/a%2Fb.pdf"],
    ["a backslash", "tmp/usr_alice/..\\usr_bob\\a.pdf"],
    ["a query", "tmp/usr_alice/2026-12-21-abcdefgh.pdf?versionId=1"],
    ["a fragment", "tmp/usr_alice/2026-12-21-abcdefgh.pdf#page=2"],
    ["a trailing line feed", "tmp/usr_alice/2026-12-21-abcdefgh.pdf\n"],
    ["a carriage return", "tmp/usr_alice/2026-12-21\r-abcdefgh.pdf"],
    ["a NUL", "tmp/usr_alice/2026-12-21-abcdefgh\x00.pdf"],
    ["a tab", "tmp/usr_alice/2026-12-21-abcdefgh.pdf\t"],
    ["a DEL", "tmp/usr_alice/2026-12-21-abcdefgh\x7f.pdf"],
    ["a C1 control", "tmp/usr_alice/2026-12-21-abcdefgh\x85.pdf"],
    ["a space", "tmp/usr_alice/my receipt.pdf"],
    ["a non-ASCII name", "tmp/usr_alice/发票.pdf"],
    ["two extensions", "tmp/usr_alice/2026-12-21-abcdefgh.tar.gz"],
    ["a bare dot", "tmp/usr_alice/2026-12-21-abcdefgh."],
    ["a 17-character extension", `tmp/usr_alice/a.${"x".repeat(17)}`],
    ["an extension alone", "tmp/usr_alice/.pdf"],
    ["a longer owner", "tmp/usr_alicex/2026-12-21-abcdefgh.pdf"],
    ["no owner segment", "tmp/2026-12-21-abcdefgh.pdf"],
    ["a leading slash", "/tmp/usr_alice/2026-12-21-abcdefgh.pdf"],
    ["another prefix case", "TMP/usr_alice/2026-12-21-abcdefgh.pdf"],
    ["leading whitespace", " tmp/usr_alice/2026-12-21-abcdefgh.pdf"],
  ])("gives a key with %s to no one", (_label, key) => {
    expect(isTempAssetOwnedBy(key, "usr_alice")).toBe(false);
  });

  it("binds no owner that is more than one segment", () => {
    expect(isTempAssetOwnedBy("tmp/a/b/c.pdf", "a/b")).toBe(false);
    expect(isTempAssetOwnedBy("tmp/../c.pdf", "..")).toBe(false);
    expect(isTempAssetOwnedBy("tmp//c.pdf", "")).toBe(false);
  });
});

// Zero breakage: every key the upload URL issues, for any filename it accepts
// (none included) and any user id shape, passes the ownership check and the
// authorization decision that every temp-asset reader makes.
describe("every key the upload URL mints", () => {
  const owners = [
    "65a1b2c3d4e5f60718293a4b",
    "usr_3ZqE8yK9mXpN4hT2wQ7a",
    "u-_9",
  ];
  const filenames = [
    undefined,
    "",
    "receipt",
    "receipt.pdf",
    "Receipt.PDF",
    "scan.heic",
    "发票.JPEG",
    "My Receipt 2026.pdf",
    "archive.tar.gz",
    "../../etc/passwd",
    ".env",
    `a.${"x".repeat(16)}`,
  ];
  const identity = (userId: string): Identity => ({
    userId,
    method: "session",
    scopes: new Set(),
  });

  it("is owned by its uploader and authorized for their reads", async () => {
    const authorization = new AuthorizationService(
      new SourceBackedRelationshipEvaluator(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      ),
      () => undefined,
    );
    // Real signing, offline: presigning a URL makes no request.
    const storage = new AssetStorageService(
      {
        region: "us-east-1",
        bucket: "fixture",
        accessKeyId: "fixture",
        secretAccessKey: "fixture",
        uploadUrlExpiration: 300,
        downloadUrlExpiration: 600,
      } as AssetS3Config,
      authorization,
      { tempAssetMaxBytes: 20 * 1024 * 1024 },
    );
    const keys = new Set<string>();
    for (const owner of owners) {
      for (const filename of filenames) {
        for (let i = 0; i < 20; i += 1) {
          const { objectKey } = await storage.generateUploadUrl(
            identity(owner),
            filename === undefined ? {} : { filename },
          );
          keys.add(objectKey);
          expect(isTempAssetOwnedBy(objectKey, owner)).toBe(true);
          expect(isTempAssetOwnedBy(objectKey, "usr_other")).toBe(false);
          await expect(
            authorization.authorize({
              principal: identity(owner),
              action: AUTHORIZATION_ACTIONS.TEMP_ASSET_DOWNLOAD_READ,
              resource: tempAssetResource(objectKey),
            }),
          ).resolves.toMatchObject({ allowed: true });
        }
      }
    }
    expect(keys.size).toBe(owners.length * filenames.length * 20);
    expect([...keys].filter((key) => !key.includes("."))).not.toHaveLength(0);
  });
});
