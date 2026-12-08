import { describe, expect, it } from "vitest";
import type * as monaco from "monaco-editor";
import { Selection } from "monaco-editor/esm/vs/editor/editor.api.js";
import { alignAmounts } from "../monaco-beancount-actions";

function editorWithSelections(
  lines: string[],
  initialSelections: monaco.Selection[],
  eol = "\n",
) {
  let selections = initialSelections;
  let value = lines.join(eol);
  let changes = 0;
  const model = {
    getLineCount: () => lines.length,
    getLineContent: (line: number) => lines[line - 1],
    getFullModelRange: () => ({}),
    getValue: () => value,
    getEOL: () => eol,
  };
  const editor = {
    getModel: () => model,
    getSelections: () => selections,
    pushUndoStop: () => {},
    executeEdits: (
      _source: string,
      edits: { text: string }[],
      endCursorState?: monaco.Selection[],
    ) => {
      value = edits[0].text;
      changes++;
      if (endCursorState) {
        selections = endCursorState;
        return;
      }
      // This full-buffer replacement reproduced as a caret at the same
      // character offset in Monaco. Apply that fallback when no state is set.
      const { positionLineNumber, positionColumn } = selections[0];
      const beforeCaret = lines.slice(0, positionLineNumber - 1).join(eol);
      const offset =
        beforeCaret.length +
        (positionLineNumber > 1 ? eol.length : 0) +
        positionColumn -
        1;
      const beforeNewCaret = value.slice(0, offset).split(eol);
      const line = beforeNewCaret.length;
      const column = beforeNewCaret[line - 1].length + 1;
      selections = [new Selection(line, column, line, column)];
    },
  };
  return {
    align: (column?: number) =>
      alignAmounts(
        editor as unknown as monaco.editor.IStandaloneCodeEditor,
        column,
      ),
    changes: () => changes,
    lines: () => value.split(eol),
    selections: () => selections,
  };
}

describe("Align Amounts selections", () => {
  const posting = "  Assets:Mixed   50.00   EUR";
  const amountStart = posting.indexOf("50.00") + 1;
  const amountEnd = amountStart + "50.00".length;

  it("keeps carets and a backwards selection through a large replacement", () => {
    const lines = [...Array<string>(1400).fill(posting), ""];
    const editor = editorWithSelections(lines, [
      new Selection(1200, posting.length + 1, 1200, posting.length + 1),
      new Selection(1300, amountEnd, 1300, amountStart),
      new Selection(1400, 5, 1400, 5),
      new Selection(1401, 1, 1401, 1),
    ]);
    editor.align(50);

    const aligned = editor.lines();
    expect(aligned.filter((line, index) => line !== lines[index])).toHaveLength(
      1400,
    );
    expect(aligned[1299].indexOf("EUR") + 1).toBe(50);
    const start = aligned[1299].indexOf("50.00") + 1;
    expect(editor.selections()).toEqual([
      new Selection(
        1200,
        aligned[1199].length + 1,
        1200,
        aligned[1199].length + 1,
      ),
      new Selection(1300, start + "50.00".length, 1300, start),
      new Selection(1400, 5, 1400, 5),
      new Selection(1401, 1, 1401, 1),
    ]);
  });

  it("clamps removed padding at the account boundary without changing selection direction", () => {
    const account = "  Assets:Mixed";
    const widePosting = account + " ".repeat(50) + "50.00 EUR";
    const editor = editorWithSelections(
      [widePosting, widePosting],
      [
        new Selection(1, account.length + 2, 1, account.length + 2),
        new Selection(2, widePosting.length + 1, 2, account.length + 2),
      ],
      "\r\n",
    );
    editor.align(30);

    const [line] = editor.lines();
    expect(line.indexOf("EUR") + 1).toBe(30);
    expect(editor.selections()).toEqual([
      new Selection(1, account.length + 1, 1, account.length + 1),
      new Selection(2, line.length + 1, 2, account.length + 1),
    ]);
  });

  it("leaves a CRLF document with no alignment work unchanged", () => {
    const editor = editorWithSelections(
      ["; Nothing to align", ""],
      [new Selection(2, 1, 2, 1)],
      "\r\n",
    );
    editor.align();
    expect(editor.changes()).toBe(0);
  });
});
