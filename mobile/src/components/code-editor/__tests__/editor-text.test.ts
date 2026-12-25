import fs from "fs";
import path from "path";
import {
  EDITOR_LINE_SEPARATOR,
  editorText,
  pastedText,
  servedEntryText,
} from "../editor-text";
import { withLineEnding } from "../../../common/ledger-file-content";

// w21/815: CodeMirror's default separator broke lines at a lone carriage
// return, so a save rewrote "Order 12\r34" to two lines and an error's line
// number landed early. The editor is a DOM component on ESM-only CodeMirror
// the unit runner cannot load, so its wiring is checked on source.
describe("the editor's text", () => {
  it("reads CRLF as LF and keeps a lone carriage return", () => {
    expect(editorText('2026-10-20 * "Order 12\r34"\r\n  Assets:Cash\r\n')).toBe(
      '2026-10-20 * "Order 12\r34"\n  Assets:Cash\n',
    );
    expect(editorText("a\nb\n")).toBe("a\nb\n");
    expect(EDITOR_LINE_SEPARATOR).toBe("\n");
  });

  it("numbers lines as Beancount does", () => {
    const text = 'x\n2026-10-20 * "Order 12\r34"\n  Assets:Cash\n';
    expect(editorText(text).split(EDITOR_LINE_SEPARATOR).length).toBe(4);
  });

  it("is what the editor loads, compares and splits by", () => {
    const source = fs
      .readFileSync(path.join(__dirname, "..", "code-editor.tsx"), "utf8")
      .replace(/\s+/g, "");
    expect(
      source.includes("EditorState.lineSeparator.of(EDITOR_LINE_SEPARATOR),"),
    ).toBe(true);
    // The first text, and one that comes later: loaded or compared.
    expect(source.includes("doc:editorText(documentSpec.value),")).toBe(true);
    expect(source.includes("consttext=editorText(documentSpec.value);")).toBe(
      true,
    );
    expect(source.split("doc:text,").length - 1).toBe(1);
    expect(source.includes("if(text!==view.state.doc.toString())")).toBe(true);
    expect(source.includes("doc:documentSpec.value")).toBe(false);
    expect(
      source.includes(
        'Text.of(editorText(documentSpec.savedValue).split("\\n"))',
      ),
    ).toBe(true);
  });
});

// w23-routine/511; the screen's side is in its `windows-line-endings.test.ts`.
describe("an entry's source as the server hands it over", () => {
  it("loses the end of its last line break, and no other `\\r`", () => {
    for (const [slice, text] of [
      ['* "a\rb"\r\n  A:B\r', '* "a\rb"\n  A:B'],
      // One line, and a line that ends in `\r\r\n`.
      ["pad A:B A:C\r", "pad A:B A:C"],
      ["a\r\r\nb\r\r", "a\r\nb\r"],
      ["a\nb", "a\nb"],
      ["", ""],
    ]) {
      expect(editorText(servedEntryText(slice))).toBe(text);
    }
  });
});

// w21/940: saving a `\r\r\n` file dropped one carriage return from every line.
describe("a file's line endings across open and save", () => {
  it("round-trips a doubled carriage return byte for byte", () => {
    for (const file of [
      "a\r\nb\r\nc\r\r\n",
      "a\r\r\nb\r\r\nc\r\r\n",
      "Order 12\r34\r\nx\r\n",
    ]) {
      expect(withLineEnding(editorText(file), "\r\n")).toBe(file);
    }
    expect(withLineEnding(editorText("a\nb\n"), "\n")).toBe("a\nb\n");
  });

  it("writes a pasted CRLF text with the file's own ending", () => {
    expect(withLineEnding(pastedText("x\r\ny"), "\r\n")).toBe("x\r\ny");
    expect(withLineEnding(pastedText("x\r\ny"), "\n")).toBe("x\ny");
  });

  it("filters what the editor takes from the clipboard", () => {
    const source = fs
      .readFileSync(path.join(__dirname, "..", "code-editor.tsx"), "utf8")
      .replace(/\s+/g, "");
    expect(
      source.includes(
        "EditorView.clipboardInputFilter.of((text)=>pastedText(text)),",
      ),
    ).toBe(true);
  });
});

// w21/941: Cmd-S on a clean buffer sent an unchanged file as a write.
describe("the editor's save request", () => {
  it("does nothing for a buffer equal to the saved document", () => {
    const source = fs
      .readFileSync(path.join(__dirname, "..", "code-editor.tsx"), "utf8")
      .replace(/\s+/g, "");
    const start = source.indexOf("requestSaveRef.current=()=>{");
    const guard = source.indexOf(
      "if(document.eq(savedDocumentRef.current))return;",
      start,
    );
    const send = source.indexOf(
      "onSaveRef.current(content,epoch,revision)",
      start,
    );
    expect(start > -1 && guard > start && send > guard).toBe(true);
  });
});
