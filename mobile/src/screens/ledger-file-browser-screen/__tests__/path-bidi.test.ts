import fs from "fs";
import path from "path";
import { isolateLtr, isolatePath } from "../../../common/bidi";
import { isolateFileName } from "../utils";

// w23-routine/308: interpolating raw paths into LedgerFileBrowserScreen toasts,
// alerts, and conflict messages reversed Persian/Arabic paths and mangled
// `2026.bean` into `bean.2026` inside Persian RTL sentences.
describe("isolateFileName", () => {
  it("isolates nested paths with Persian/Arabic segments root-first", () => {
    const dated = "qa-20261208/بانک/2026.bean";
    const multiRtl = "qa-20261208/بانک/ملی/notes.bean";
    expect(isolateFileName(dated)).toBe(isolatePath(dated));
    expect(isolateFileName(dated)).not.toBe(dated);
    expect(isolateFileName(dated).replace(/[⁦⁨⁩]/g, "")).toBe(dated);
    expect(isolateFileName(multiRtl)).toBe(isolatePath(multiRtl));
    expect(isolateFileName(multiRtl).replace(/[⁦⁨⁩]/g, "")).toBe(multiRtl);
  });

  it("isolates single-segment and digit-leading ASCII names against RTL reordering", () => {
    // Inside `\u200F{{name}} حذف شد` or `\u200F«{{name}}» حذف شود؟ ...`, raw
    // `2026.bean` reorders to `bean.2026` and `2026/jan.bean` to `jan.bean/2026`.
    expect(isolateFileName("2026.bean")).toBe(isolateLtr("2026.bean"));
    expect(isolateFileName("2026/jan.bean")).toBe(isolateLtr("2026/jan.bean"));
    expect(isolateFileName("qa-20261208-sub/note.bean")).toBe(
      isolateLtr("qa-20261208-sub/note.bean"),
    );
    expect(isolateFileName("main.bean")).toBe(isolateLtr("main.bean"));
  });

  it("handles a single RTL segment and empty input", () => {
    expect(isolateFileName("بانک")).toBe(isolatePath("بانک"));
    expect(isolateFileName("")).toBe("");
  });
});

describe("LedgerFileBrowserScreen path interpolations", () => {
  const source = fs
    .readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8")
    .replace(/\s+/g, "");

  it("isolates every create, conflict, and delete toast/alert/validation path", () => {
    for (const expected of [
      't("ledgerFileNameExists",{name:isolateFileName(check.existing??check.filename??""),})',
      't("ledgerFolderNameExists",{name:isolateFileName(check.existing??""),})',
      't("ledgerCreateFileIncludeFailed",{name:isolateFileName(filename),})',
      't("ledgerCreateFileSuccess",{name:isolateFileName(filename),})',
      't("ledgerCreateFileSuccessIn",{name:isolateFileName(filename),ledger:isolateFileName(ledgerId),})',
      't("ledgerFolderNameExists",{name:isolateFileName(existing),})',
      't("ledgerFileNameExists",{name:isolateFileName(existing),})',
      't("ledgerDeleteFileSuccess",{name:isolateFileName(entry.name),})',
      't("ledgerDeleteFileMessage",{name:isolateFileName(entry.name)})',
      't("ledgerDeleteFileIncludedMessage",{name:isolateFileName(entry.name),includers:includers.map(isolateFileName).join(","),})',
    ]) {
      expect([expected, source.includes(expected)]).toEqual([expected, true]);
    }
  });

  it("keeps VoiceOver accessibilityLabel strings plain without bidi controls", () => {
    expect(
      source.includes(
        'accessibilityLabel={t(isDir?"ledgerFilesFolderLabel":"ledgerFilesFileLabel",{name:entry.name},)}',
      ),
    ).toBe(true);
    expect(
      source.includes(
        'accessibilityLabel={t("ledgerDeleteFile",{name:entry.name})}',
      ),
    ).toBe(true);
    expect(
      source.includes('t("ledgerNavigateUpTo",{folder:parentFolder})'),
    ).toBe(true);
  });
});
