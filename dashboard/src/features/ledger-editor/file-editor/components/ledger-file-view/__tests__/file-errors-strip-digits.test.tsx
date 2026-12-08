import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { FileErrorsStrip } from "../file-errors-strip";

/**
 * In Persian each error read `خط 12` beside the tree's `۲ خطا` (w5/1272).
 * The catalog is mocked as English, so the language shows in the digits.
 */
afterEach(() => i18n.changeLanguage("en"));

const errors = [
  { filename: "main.bean", lineno: 12, message: "Duplicate entry" },
  { filename: "main.bean", lineno: 1234, message: "Unbalanced" },
];

describe("FileErrorsStrip line numbers", () => {
  it.each([
    ["fa", "Line ۱۲", "Line ۱۲۳۴"],
    // Never grouped: the same number as the editor's gutter.
    ["en", "Line 12", "Line 1234"],
  ])("writes them in %s as %s and %s", async (language, first, second) => {
    await i18n.changeLanguage(language);
    render(<FileErrorsStrip errors={errors} onGoToLine={vi.fn()} />);
    expect(screen.getByText(first)).toBeInTheDocument();
    expect(screen.getByText(second)).toBeInTheDocument();
  });
});
