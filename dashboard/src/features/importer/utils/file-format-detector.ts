/**
 * File format detection utility for the importer
 */

export type FileFormat = "csv" | "pdf" | "ofx" | "image" | "unknown";

/**
 * The images the server's AI parser reads (`MODEL_IMAGE_TYPES`); it refuses
 * any other before the model (w21/325), so the page refuses them first.
 */
export const READABLE_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
];
export const READABLE_IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "gif", "webp"];
/** Images a browser may hand over with no type (a HEIC on Windows). */
const OTHER_IMAGE_EXTENSIONS = [
  "heic",
  "heif",
  "tif",
  "tiff",
  "svg",
  "bmp",
  "avif",
];

const extensionOf = (name: string) =>
  name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";

/**
 * For an image: whether the AI reads it, and its format's name (`HEIC` for
 * `image/heic` or `photo.heic`, `SVG` for `image/svg+xml`). Null for any
 * other file. The browser's type decides; the extension only without one.
 */
export function imageFile(
  file: File,
): { readable: boolean; format: string } | null {
  const type = file.type.toLowerCase();
  const extension = extensionOf(file.name);
  if (type) {
    if (!type.startsWith("image/")) return null;
    const subtype = type.slice("image/".length).split(/[+;]/)[0];
    return {
      readable: READABLE_IMAGE_TYPES.includes(type),
      format: (extension || subtype).toUpperCase(),
    };
  }
  if (READABLE_IMAGE_EXTENSIONS.includes(extension)) {
    return { readable: true, format: extension.toUpperCase() };
  }
  return OTHER_IMAGE_EXTENSIONS.includes(extension)
    ? { readable: false, format: extension.toUpperCase() }
    : null;
}

/**
 * Detect file format based on file extension and MIME type
 */
export function detectFileFormat(file: File): FileFormat {
  const extension = file.name.split(".").pop()?.toLowerCase();
  const mimeType = file.type.toLowerCase();

  // CSV detection
  if (extension === "csv" || mimeType === "text/csv") {
    return "csv";
  }

  // PDF detection
  if (extension === "pdf" || mimeType === "application/pdf") {
    return "pdf";
  }

  // OFX detection (Open Financial Exchange)
  if (extension === "ofx" || extension === "qfx") {
    return "ofx";
  }

  // Image detection
  if (
    READABLE_IMAGE_EXTENSIONS.includes(extension || "") ||
    mimeType.startsWith("image/")
  ) {
    return "image";
  }

  return "unknown";
}

/**
 * Get human-readable format name
 */
export function getFormatDisplayName(format: FileFormat): string {
  const names: Record<FileFormat, string> = {
    csv: "CSV",
    pdf: "PDF",
    ofx: "OFX",
    image: "Image",
    unknown: "Unknown",
  };
  return names[format];
}

/**
 * Check if file format is supported
 */
export function isSupportedFormat(format: FileFormat): boolean {
  return ["csv", "pdf", "ofx", "image"].includes(format);
}

/**
 * Get MIME type for file format
 */
export function getMimeType(fileName: string, format: FileFormat): string {
  const extension = fileName.split(".").pop()?.toLowerCase();

  switch (format) {
    case "pdf":
      return "application/pdf";
    case "csv":
      return "text/csv";
    case "ofx":
      return "application/x-ofx";
    case "image":
      if (extension === "png") return "image/png";
      if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
      return "image/png";
    default:
      return "application/octet-stream";
  }
}
