/**
 * Download a blob through a temporary anchor click. The temporary object URL
 * is always revoked, including when click() throws.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.setAttribute("href", url);
  link.setAttribute("download", filename);
  link.style.visibility = "hidden";

  let appended = false;
  try {
    document.body.appendChild(link);
    appended = true;
    link.click();
  } finally {
    try {
      if (appended) {
        document.body.removeChild(link);
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
