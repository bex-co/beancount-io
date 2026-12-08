import { downloadBlob } from "./download-blob";

/** Download UTF-8 plain text with a caller-supplied text MIME type. */
export function downloadText(
  content: string,
  filename: string,
  mimeType: string = "text/plain;charset=utf-8",
): void {
  downloadBlob(new Blob([content], { type: mimeType }), filename);
}
