import {
  classifyFile,
  isUnreadableFile,
  resolveMediaType,
  statementMediaType,
  uploadedMediaType,
} from "../media-type-utils";

const MEDIA_TYPE_XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

describe("classifyFile", () => {
  describe("format fallback (no mediaType)", () => {
    it("should return text for statement and plaintext format aliases", () => {
      expect(classifyFile("csv")).toBe("text");
      expect(classifyFile("ofx")).toBe("text");
      expect(classifyFile("qfx")).toBe("text");
      expect(classifyFile("qif")).toBe("text");
      expect(classifyFile("text")).toBe("text");
      expect(classifyFile("plaintext")).toBe("text");
      expect(classifyFile("txt")).toBe("text");
      expect(classifyFile("json")).toBe("text");
      expect(classifyFile("xml")).toBe("text");
    });

    it("should return image for jpg, jpeg, png, gif, webp, image", () => {
      expect(classifyFile("jpg")).toBe("image");
      expect(classifyFile("jpeg")).toBe("image");
      expect(classifyFile("png")).toBe("image");
      expect(classifyFile("gif")).toBe("image");
      expect(classifyFile("webp")).toBe("image");
      expect(classifyFile("image")).toBe("image");
    });

    it("should return file for pdf", () => {
      expect(classifyFile("pdf")).toBe("file");
    });

    it("should return file for xlsx, xls", () => {
      expect(classifyFile("xlsx")).toBe("file");
      expect(classifyFile("xls")).toBe("file");
    });

    it("should be case-insensitive", () => {
      expect(classifyFile("CSV")).toBe("text");
      expect(classifyFile("PNG")).toBe("image");
    });
  });

  describe("mediaType takes precedence", () => {
    it("should return image when mediaType starts with image/", () => {
      expect(classifyFile("unknown", "image/jpeg")).toBe("image");
      expect(classifyFile("unknown", "image/png")).toBe("image");
    });

    it("should return text for text/* media types", () => {
      expect(classifyFile("unknown", "text/plain")).toBe("text");
      expect(classifyFile("unknown", "text/csv")).toBe("text");
    });

    it("should return text for application/json, application/xml, application/x-ofx", () => {
      expect(classifyFile("unknown", "application/json")).toBe("text");
      expect(classifyFile("unknown", "application/xml")).toBe("text");
      expect(classifyFile("unknown", "application/x-ofx")).toBe("text");
    });

    it("recognizes QIF/QFX media types including case and parameters", () => {
      for (const mediaType of [
        "application/qif",
        "application/x-qif",
        "application/vnd.intu.qfx",
        "APPLICATION/X-QIF; charset=UTF-8",
      ]) {
        expect(classifyFile("unknown", mediaType)).toBe("text");
      }
      expect(resolveMediaType("qif")).toBe("application/x-qif");
    });

    it("should return file for application/pdf", () => {
      expect(classifyFile("unknown", "application/pdf")).toBe("file");
    });

    it("should ignore application/octet-stream and fall back to format", () => {
      expect(classifyFile("csv", "application/octet-stream")).toBe("text");
      expect(classifyFile("png", "application/octet-stream")).toBe("image");
      expect(classifyFile("pdf", "application/octet-stream")).toBe("file");
      expect(classifyFile("qif", "application/octet-stream")).toBe("text");
    });
  });
});

describe("uploadedMediaType", () => {
  // w31-routine/396: the stored type keeps the spelling the upload URL signed.
  it.each([
    ['application/pdf; name="r.pdf"', "application/pdf"],
    ["Application/PDF", "application/pdf"],
    ["image/jpeg; charset=binary", "image/jpeg"],
    ["IMAGE/JPEG", "image/jpeg"],
    ["image/heic", "image/heic"],
  ])("reads %p as %p, whatever the key says", (stored, mediaType) => {
    expect(uploadedMediaType(stored, "tmp/usr_1/r.csv")).toBe(mediaType);
  });

  // w1/231: an upload that declared no usable type is read by its extension.
  it.each([undefined, "binary/octet-stream", "Application/Octet-Stream"])(
    "reads %p by the key's extension",
    (stored) => {
      expect(uploadedMediaType(stored, "tmp/usr_1/r.JPG")).toBe("image/jpeg");
      expect(uploadedMediaType(stored, "tmp/usr_1/receipt")).toBeUndefined();
    },
  );
});

// w31-routine/411: a CSV signed with a spreadsheet type went to the model as a file
// part, which both providers refuse.
describe("statementMediaType", () => {
  const XLS = "application/vnd.ms-excel";

  it.each([
    [XLS, "tmp/usr_1/s.csv", "csv"],
    [XLS, "tmp/usr_1/s", "csv"],
    [XLS, "tmp/usr_1/s", " CSV "],
    [XLS, "tmp/usr_1/s.CSV", "xls"],
    ["Application/VND.MS-Excel; charset=x", "tmp/usr_1/s.csv", "csv"],
    ["application/csv", "tmp/usr_1/s", "xlsx"],
    ["application/x-csv", "tmp/usr_1/s.xlsx", "pdf"],
    ["text/csv", "tmp/usr_1/s.xls", "xls"],
  ])("reads %p on %p with format %p as text/csv", (stored, key, format) => {
    expect(statementMediaType(stored, key, format)).toBe("text/csv");
  });

  it.each([
    [XLS, "tmp/usr_1/s.xls", "xls", XLS],
    [XLS, "tmp/usr_1/s", "xlsx", XLS],
    ["application/pdf", "tmp/usr_1/s.csv", "csv", "application/pdf"],
    [undefined, "tmp/usr_1/s.xlsx", "csv", MEDIA_TYPE_XLSX],
    [undefined, "tmp/usr_1/s", "csv", undefined],
  ])(
    "reads %p on %p with format %p as %p",
    (stored, key, format, mediaType) => {
      expect(statementMediaType(stored, key, format)).toBe(mediaType);
    },
  );
});

describe("isUnreadableFile", () => {
  it.each([
    ["xlsx", MEDIA_TYPE_XLSX],
    ["xls", "application/vnd.ms-excel"],
    ["ods", "application/vnd.oasis.opendocument.spreadsheet"],
    ["docx", "application/msword"],
    ["csv", "application/zip"],
    ["xlsx", undefined],
    ["docx", undefined],
    ["heic", undefined],
  ])("refuses format %p stored as %p", (format, mediaType) => {
    expect(isUnreadableFile(format, mediaType)).toBe(true);
  });

  it.each([
    ["pdf", "application/pdf"],
    ["pdf", undefined],
    ["PDF", undefined],
    ["xlsx", "text/csv"],
    ["csv", undefined],
    ["ofx", "application/x-ofx"],
    ["jpg", "image/jpeg"],
    ["image", undefined],
  ])("reads format %p stored as %p", (format, mediaType) => {
    expect(isUnreadableFile(format, mediaType)).toBe(false);
  });
});
