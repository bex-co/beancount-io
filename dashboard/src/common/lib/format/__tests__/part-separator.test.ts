import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "@/i18n/config";
import { partSeparator } from "../part-separator";

// w23-routine/390: Persian's zero `۰` is a dot at mid height, so the Net Worth
// card's "۱ ·" read as "۱۰".
describe("partSeparator", () => {
  it("is the Persian comma in Persian, with or without a region", () => {
    expect(partSeparator("fa")).toBe("، ");
    expect(partSeparator("fa-IR")).toBe("، ");
  });

  it("is the middle dot in every other language", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      if (language === "fa") continue;
      expect([language, partSeparator(language)]).toEqual([language, " · "]);
    }
    expect(partSeparator("en-US")).toBe(" · ");
    expect(partSeparator("xx")).toBe(" · ");
  });
});
