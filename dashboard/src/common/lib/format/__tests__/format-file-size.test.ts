import { describe, expect, it } from "vitest";
import { formatFileSize } from "../format-file-size";

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

describe("formatFileSize", () => {
  it.each([
    [0, "0 B"],
    [1, "1 B"],
    [512, "512 B"],
    [1023, "1023 B"],
    [KB, "1 KB"],
    [1025, "1 KB"],
    [1536, "1.5 KB"],
    [1234, "1.21 KB"],
    [MB - 1, "1024 KB"],
    [MB, "1 MB"],
    [MB * 2.75, "2.75 MB"],
    [1_234_567, "1.18 MB"],
    [123_456_789, "117.74 MB"],
    [GB - 1, "1024 MB"],
    [GB, "1 GB"],
    [GB * 1.5, "1.5 GB"],
    // GB is the largest unit.
    [GB * 2048, "2048 GB"],
    [1.5, "1.5 B"],
    [0.5, "0.5 B"],
    [-KB, "-1 KB"],
    [-MB, "-1 MB"],
  ])("writes %s bytes as %s in English", (bytes, expected) => {
    expect(formatFileSize(bytes, "en")).toBe(expected);
  });

  it.each([
    [0, "0 B"],
    [30, "30 B"],
    [MB, "1 MB"],
    [12_000_000, "11.4 MB"],
    [2560, "2.5 KB"],
  ])("writes %s bytes to one decimal as %s", (bytes, expected) => {
    expect(formatFileSize(bytes, "en", 1)).toBe(expected);
  });

  // A point-decimal size reads as another magnitude in German, and Latin
  // digits sat beside Persian dates in the Files list (w5/1272).
  it.each([
    ["de", 318_157, "310,7 KB"],
    ["de", 1956, "1,91 KB"],
    ["fa", 318_157, "۳۱۰٫۷ KB"],
    ["fa", 1956, "۱٫۹۱ KB"],
    ["fa", 0, "۰ B"],
  ])("writes the size the %s way: %s bytes as %s", (language, bytes, size) => {
    expect(formatFileSize(bytes, language)).toBe(size);
  });

  it("never groups a size, as a file list's column expects", () => {
    expect(formatFileSize(1023, "de")).toBe("1023 B");
    expect(formatFileSize(MB - 1, "fa")).toBe("۱۰۲۴ KB");
  });
});
