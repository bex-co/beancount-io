import type * as monaco from "monaco-editor";

// Beancount currency pattern (uppercase letters, numbers, underscores, etc.)
const CURRENCY_RE = "[A-Z][A-Z0-9_'.-]*";

// Regex to match posting lines with amounts
// Captures: (account/prefix) (number) (gap before currency) (currency and rest)
const ALIGN_RE = new RegExp(
  `^([^";]*?)\\s+([-+]?\\s*[\\d,]+(?:\\.\\d*)?)(\\s+)(${CURRENCY_RE}\\b.*)`,
);

/**
 * The column (1-based) currencies line up at when the ledger sets no
 * `currency-column`, Fava's default.
 */
const CURRENCY_COLUMN = 61;

/** `line` with its amount's currency at the column; others unchanged. */
export function alignLine(
  line: string,
  currencyColumn: number = CURRENCY_COLUMN,
): string {
  const match = ALIGN_RE.exec(line);
  if (!match) return line;
  const [, prefix, number, , rest] = match;
  // Calculate spaces needed to align to currency column
  // -4 accounts for the two spaces before and after the number
  const numSpaces = currencyColumn - prefix.length - number.length - 4;
  const spaces = " ".repeat(Math.max(0, numSpaces));
  return `${prefix}${spaces}  ${number} ${rest}`;
}

/**
 * Align amounts in Beancount posting lines to a specific column
 * Based on Fava's align() function
 */
export function alignAmounts(
  editor: monaco.editor.IStandaloneCodeEditor,
  currencyColumn: number = CURRENCY_COLUMN,
): void {
  const model = editor.getModel();
  if (!model) return;

  const lines: string[] = [];
  const totalLines = model.getLineCount();
  // A narration can span lines; a line that starts inside its quotes is
  // string content, however much it looks like a posting (w4/1013).
  let inString = false;

  for (let i = 1; i <= totalLines; i++) {
    const line = model.getLineContent(i);
    const startsInString = inString;
    inString = endsInsideString(line, inString);
    lines.push(startsInString ? line : alignLine(line, currencyColumn));
  }

  const newContent = lines.join(model.getEOL());
  if (newContent === model.getValue()) return;

  // Keep positions in the account and move positions in each following
  // field with its text. Positions in removed padding stop at the field edge.
  const alignedColumn = (lineNumber: number, column: number) => {
    const before = model.getLineContent(lineNumber);
    const after = lines[lineNumber - 1];
    if (before === after) return column;

    const [matched, prefix, , currencyGap, rest] = ALIGN_RE.exec(before)!;
    const prefixEnd = prefix.length + 1;
    if (column <= prefixEnd) return column;

    const currencyStart = matched.length - rest.length + 1;
    const alignedCurrencyStart = after.length - rest.length + 1;
    const currencyShift = alignedCurrencyStart - currencyStart;
    if (column >= currencyStart) {
      return Math.min(after.length + 1, column + currencyShift);
    }
    const alignedAmountEnd = alignedCurrencyStart - 1;
    const amountShift = currencyShift + currencyGap.length - 1;
    return Math.max(
      prefixEnd,
      Math.min(alignedAmountEnd, column + amountShift),
    );
  };
  const selections = editor.getSelections()?.map((selection) => {
    const { startLineNumber, endLineNumber } = selection;
    const start = alignedColumn(startLineNumber, selection.startColumn);
    const end = alignedColumn(endLineNumber, selection.endColumn);
    // Move the endpoint that widens the range first, so its direction
    // survives even when the new range lies entirely beyond the old one.
    return start > selection.startColumn
      ? selection
          .setEndPosition(endLineNumber, end)
          .setStartPosition(startLineNumber, start)
      : selection
          .setStartPosition(startLineNumber, start)
          .setEndPosition(endLineNumber, end);
  });

  // executeEdits records the edit but pushes no Undo stop, so it joined the
  // typing before it and one Undo took both (w4/969). Stops on both sides
  // make the alignment its own step.
  editor.pushUndoStop();
  editor.executeEdits(
    "align-amounts",
    [{ range: model.getFullModelRange(), text: newContent }],
    selections,
  );
  editor.pushUndoStop();
}

/**
 * Whether `line` leaves a string open, given whether it began inside one.
 * Inside a string `\` escapes the next character and `"` closes it; outside,
 * `"` opens one and `;` starts a comment that runs to the end of the line.
 */
export function endsInsideString(line: string, inside: boolean): boolean {
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (inside) {
      if (char === "\\") i += 1;
      else if (char === '"') inside = false;
    } else if (char === '"') {
      inside = true;
    } else if (char === ";") {
      break;
    }
  }
  return inside;
}

/**
 * Toggle line comments on selected lines or current line
 * Uses Monaco's built-in comment action
 */
export function toggleComment(
  editor: monaco.editor.IStandaloneCodeEditor,
): void {
  editor.trigger("keyboard", "editor.action.commentLine", {});
}

/**
 * Fold all foldable regions in the editor
 */
export function foldAll(editor: monaco.editor.IStandaloneCodeEditor): void {
  editor.trigger("keyboard", "editor.foldAll", {});
}

/**
 * Unfold all folded regions in the editor
 */
export function unfoldAll(editor: monaco.editor.IStandaloneCodeEditor): void {
  editor.trigger("keyboard", "editor.unfoldAll", {});
}

/**
 * Register keyboard shortcuts for editor actions
 * Should be called in the editor's onMount callback
 *
 * `currencyColumn` is read on every Align Amounts, as Fava reads its
 * `currency-column` option, so a value refreshed after mounting applies.
 */
export function registerEditorShortcuts(
  editor: monaco.editor.IStandaloneCodeEditor,
  monaco: typeof import("monaco-editor"),
  currencyColumn: () => number | undefined = () => undefined,
): void {
  // Cmd+d or Ctrl+d - Align Amounts
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyD, () => {
    alignAmounts(editor, currencyColumn());
  });

  // Cmd+/ or Ctrl+/ - Toggle Comment
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Slash, () => {
    toggleComment(editor);
  });

  // Cmd+Alt+[ or Ctrl+Alt+[ - Fold All
  editor.addCommand(
    monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.BracketLeft,
    () => {
      foldAll(editor);
    },
  );

  // Cmd+Alt+] or Ctrl+Alt+] - Unfold All
  editor.addCommand(
    monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.BracketRight,
    () => {
      unfoldAll(editor);
    },
  );
}
