import { formatUngrouped } from "./format-number";

const UNITS = ["B", "KB", "MB", "GB"];

/**
 * A file size in binary units, its number written the language's way:
 * `310.7 KB` in English, `310,7 KB` in German, `۳۱۰٫۷ KB` in Persian. A
 * point-decimal size read as the wrong magnitude in German (w5/1272). The
 * unit labels stay as they are.
 */
export const formatFileSize = (
  bytes: number,
  locale: string,
  decimals = 2,
): string => {
  const absBytes = Math.abs(bytes);
  const unit =
    absBytes < 1
      ? 0
      : Math.min(Math.floor(Math.log(absBytes) / Math.log(1024)), 3);
  const value = formatUngrouped(bytes / 1024 ** unit, locale, decimals);
  return `${value} ${UNITS[unit]}`;
};
