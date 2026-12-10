import {
  isMediaType,
  mediaTypeCharset,
  mediaTypeEssence,
  receiptExtensionOf,
} from "../media-type";

// One rule for both ends of an upload (w31-routine/396): what the URL signer accepts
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

// w31-routine/412: a parse decodes a text upload in the charset its stored type names.
describe("media type charset", () => {
  it.each([
    ["text/csv; charset=windows-1252", "windows-1252"],
    ['text/csv; Charset="windows-1252"', "windows-1252"],
    ["text/csv ; CHARSET=utf-8", "utf-8"],
    ["text/csv;charset=latin1;header=present", "latin1"],
    ['text/plain; name="a; charset=bad"; charset=cp1250', "cp1250"],
    ['text/plain; charset="x\\"y"', 'x"y'],
  ])("reads %p as %p", (value, charset) => {
    expect(mediaTypeCharset(value)).toBe(charset);
  });

  it.each([
    undefined,
    "",
    "text/csv",
    "text/csv; header=present",
    'text/plain; name="charset=utf-8"',
    "not-a-mime; charset=utf-8",
    "text/csv; charset=",
  ])("reads no charset from %p", (value) => {
    expect(mediaTypeCharset(value)).toBeUndefined();
  });
});

// The extension a git-stored receipt takes when its upload key has none
// (w31-routine/431): the one its stored type names, read by its essence.
describe("receiptExtensionOf", () => {
  it.each([
    ["application/pdf", ".pdf"],
    ["Application/PDF", ".pdf"],
    ['application/pdf; name="r.pdf"', ".pdf"],
    ["image/jpeg", ".jpg"],
    ["image/heic", ".heic"],
    ["image/heif", ".heif"],
    ["image/tiff", ".tif"],
    ["text/plain; charset=utf-8", ".txt"],
    ["text/html", ".html"],
    ["message/rfc822", ".eml"],
  ])("names %p %p", (value, extension) => {
    expect(receiptExtensionOf(value)).toBe(extension);
  });

  it.each([
    undefined,
    "",
    "binary/octet-stream",
    "application/octet-stream",
    "application/x-unknown",
    "not-a-mime",
  ])("names none for %p", (value) => {
    expect(receiptExtensionOf(value)).toBe("");
  });
});
