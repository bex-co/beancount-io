import { mediaTypeEssence } from "@/shared/media-type";

export type FileCategory = "text" | "image" | "file";

const TEXT_FORMATS = new Set([
  "csv",
  "ofx",
  "qfx",
  "qif",
  "txt",
  "text",
  "plaintext",
  "json",
  "xml",
]);
const TEXT_MEDIA_TYPES = new Set([
  "application/json",
  "application/xml",
  "application/x-ofx",
  "application/vnd.intu.qfx",
  "application/qif",
  "application/x-qif",
]);
const IMAGE_FORMATS = new Set(["jpg", "jpeg", "png", "gif", "webp", "image"]);

/** Image formats the models read. */
export const MODEL_IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

const MEDIA_TYPE_MAP: Record<string, string> = {
  csv: "text/csv",
  pdf: "application/pdf",
  ofx: "application/x-ofx",
  qfx: "application/x-ofx",
  qif: "application/x-qif",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  json: "application/json",
  xml: "application/xml",
  txt: "text/plain",
  text: "text/plain",
  plaintext: "text/plain",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  image: "image/*",
};

export function classifyFile(format: string, mediaType?: string): FileCategory {
  const normalizedMediaType = mediaTypeEssence(mediaType);
  const mt =
    normalizedMediaType && normalizedMediaType !== "application/octet-stream"
      ? normalizedMediaType
      : null;
  const fmt = format.trim().toLowerCase();

  if (mt) {
    if (mt.startsWith("image/")) return "image";
    if (mt.startsWith("text/") || TEXT_MEDIA_TYPES.has(mt)) return "text";
    return "file";
  }

  if (IMAGE_FORMATS.has(fmt)) return "image";
  if (TEXT_FORMATS.has(fmt)) return "text";
  return "file";
}

export function resolveMediaType(format: string, mediaType?: string): string {
  if (mediaType && mediaType !== "application/octet-stream") return mediaType;
  return MEDIA_TYPE_MAP[format.toLowerCase()] ?? "application/octet-stream";
}

/**
 * Whether the parsing models refuse an upload of this format and type. Text
 * goes to them as text and an image as an image part, but a file part reaches
 * them only as a PDF: both providers refuse any other type (a spreadsheet, a
 * Word file) while building the request, and a parse failed as an internal
 * error with no request sent (w31-routine/411).
 */
export function isUnreadableFile(format: string, mediaType?: string): boolean {
  return (
    classifyFile(format, mediaType) === "file" &&
    resolveMediaType(format, mediaType) !== "application/pdf"
  );
}

/** What an upload stores when its PUT declared no type, or a generic one. */
const GENERIC_STORED_TYPES = new Set([
  "binary/octet-stream",
  "application/octet-stream",
]);

/**
 * The type a parse reads for an uploaded object: the stored one, or the one
 * its key's extension names when the upload declared none. A PUT without a
 * `Content-Type` is stored as `binary/octet-stream`, so a JPEG uploaded as
 * the tool described it was refused as "not an image" (w1/231). The key
 * keeps the extension of the filename the upload URL was minted for.
 *
 * The stored type is read as its essence: the upload URL signs a declared
 * type as given, so `Application/PDF` or `image/jpeg; charset=binary` is
 * what the object keeps, and the format gates and the model take the
 * lowercased `type/subtype` (w31-routine/396).
 */
export function uploadedMediaType(
  contentType: string | undefined,
  objectKey: string,
): string | undefined {
  const declared = mediaTypeEssence(contentType);
  if (declared && !GENERIC_STORED_TYPES.has(declared)) return declared;
  const extension = keyExtension(objectKey);
  return extension && extension !== "image"
    ? MEDIA_TYPE_MAP[extension]
    : undefined;
}

function keyExtension(objectKey: string): string | undefined {
  return /\.([a-z0-9]+)$/iu.exec(objectKey)?.[1]?.toLowerCase();
}

/** Types a CSV is signed with that do not say `text/`. */
const CSV_MEDIA_TYPES = new Set(["application/csv", "application/x-csv"]);

/**
 * The type a statement parse reads for an upload: `uploadedMediaType`, but a
 * CSV reads as `text/csv` whatever type it was signed with. Chrome and Edge on
 * Windows give a `.csv` the type `application/vnd.ms-excel` when Excel is
 * installed, and that type and `application/csv` went to the model as a file
 * part, which it refuses (w31-routine/411). `application/vnd.ms-excel` also names an
 * Excel workbook, so it reads as CSV only when the parse is told the upload is
 * one: by `fileFormat`, or by the key's extension.
 */
export function statementMediaType(
  contentType: string | undefined,
  objectKey: string,
  format: string,
): string | undefined {
  const mediaType = uploadedMediaType(contentType, objectKey);
  if (mediaType && CSV_MEDIA_TYPES.has(mediaType)) return "text/csv";
  const toldCsv =
    format.trim().toLowerCase() === "csv" || keyExtension(objectKey) === "csv";
  return mediaType === "application/vnd.ms-excel" && toldCsv
    ? "text/csv"
    : mediaType;
}
