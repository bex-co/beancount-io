import fs from "fs";
import path from "path";

/**
 * Static guardrail: the file editor says when a ledger is read-only. It used
 * to drop the Save button and nothing else, while taps still moved the active
 * line, so nothing explained why the keyboard never came. Which notice a
 * permission read gets is rendered in access-unread.test.ts.
 */
describe("file editor read-only indicator", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "index.tsx"),
    "utf8",
  );

  it("shows the translated read-only message when the ledger cannot be written", () => {
    const start = source.indexOf("{!canWrite &&");
    expect(start === -1).toBe(false);
    const banner = source.slice(start, source.indexOf(") : null}", start));
    // A file that is not UTF-8 says so, even beside the error banner
    // (w21/042); a read-only ledger keeps its own message.
    // A file too large to open does the same (w21/185).
    expect(
      banner.includes(
        "(lossy || tooLarge || overLimit || fileErrors.length === 0)",
      ),
    ).toBe(true);
    expect(banner.includes("{t(readOnlyNotice)}")).toBe(true);
    // The file's own reasons come before the ledger's.
    const notice = source
      .slice(
        source.indexOf("const readOnlyNotice ="),
        source.indexOf('"ledgerReadOnly";'),
      )
      .replace(/\s+/g, " ");
    expect(
      notice.startsWith(
        'const readOnlyNotice = tooLarge ? "ledgerEditorTooLarge" : overLimit ? "ledgerEditorTooLargeToEdit" : lossy ? "ledgerEditorNotUtf8" : guest ? "guestReadOnlyEditor"',
      ),
    ).toBe(true);
  });

  it("still hides Save on a read-only ledger", () => {
    expect(
      source.includes("headerRight: canWrite ? headerRight : undefined"),
    ).toBe(true);
  });
});
