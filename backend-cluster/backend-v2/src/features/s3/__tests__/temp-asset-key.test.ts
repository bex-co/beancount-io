import {
  assertTempAssetKey,
  isTempAssetOwnedBy,
  tempAssetKeyExtension,
} from "../temp-asset-key";
import { BadUserInputError } from "@/shared/errors";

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
  });
});
