import { isMediaType, mediaTypeEssence } from "../media-type";

// One rule for both ends of an upload (w31/396): what the URL signer accepts
// as a media type is what a parse reads the format of.
describe("media type rule", () => {
  it.each([
    ["application/pdf", "application/pdf"],
    ['application/pdf; name="r.pdf"', "application/pdf"],
    ["Application/PDF", "application/pdf"],
    ["IMAGE/JPEG", "image/jpeg"],
    ["image/jpeg; charset=binary", "image/jpeg"],
    ["image/jpeg;charset=binary", "image/jpeg"],
    ["text/csv ; charset=utf-8", "text/csv"],
    ['text/plain; charset="a;b"', "text/plain"],
    ["image/svg+xml", "image/svg+xml"],
  ])("signs %p and reads its format as %p", (value, essence) => {
    expect(isMediaType(value)).toBe(true);
    expect(mediaTypeEssence(value)).toBe(essence);
  });

  it.each([
    undefined,
    "",
    "   ",
    "not-a-mime",
    "application/",
    "/pdf",
    "image/*",
    "; charset=utf-8",
  ])("reads no format from %p", (value) => {
    expect(mediaTypeEssence(value)).toBeUndefined();
  });

  it.each([
    "application/pdf\r\nX-Bad: 1",
    " application/pdf",
    "application/pdf ",
    "text/csv; ",
    "text/csv; badparam",
  ])("does not sign %p", (value) => {
    expect(isMediaType(value)).toBe(false);
  });
});
