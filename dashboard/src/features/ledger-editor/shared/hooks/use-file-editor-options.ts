import { useCallback, useState } from "react";
import type * as monaco from "monaco-editor";
import { useFinePointer, useMediaQuery } from "@/common/hooks/use-media-query";
import { beancountSuggestOptions } from "@/common/lib/editor/monaco-beancount-completion";

/**
 * An aligned posting's amount ends at column 59 and its currency at 63
 * (`alignAmounts`). A view between the two would wrap the currency alone, so
 * the line wraps earlier, in the spaces before the amount: what is left of
 * them keeps the amounts lined up on the second line.
 */
const AMOUNT_END = 59;
const LINE_END = 63;
const WRAP_IN_PADDING = 48;

/**
 * How a ledger's files look and behave in the editor, the same for an open
 * file and a new one. Call `watchWidth` when the editor mounts.
 */
export function useFileEditorOptions(language: string) {
  const finePointer = useFinePointer();
  const phone = useMediaQuery("(max-width: 639px)");
  const narrow = useMediaQuery("(max-width: 767px)");
  const [splitsAmounts, setSplitsAmounts] = useState(false);

  const watchWidth = useCallback(
    (editor: monaco.editor.IStandaloneCodeEditor) => {
      const measure = () => {
        const columns = editor.getLayoutInfo?.().viewportColumn;
        setSplitsAmounts(columns >= AMOUNT_END && columns < LINE_END);
      };
      measure();
      editor.onDidLayoutChange?.(measure);
    },
    [],
  );

  const options: monaco.editor.IStandaloneEditorConstructionOptions = {
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    // A narrow screen's width goes to the text: with the numbers, a phone
    // gives an aligned posting three lines. An error is found by its tinted
    // line, which the error strip jumps to.
    lineNumbers: narrow ? "off" : "on",
    lineNumbersMinChars: 3,
    // The gap between the numbers and the text: the fold controls' column
    // where they show (Monaco adds its 16px), as much without them.
    lineDecorationsWidth: narrow || finePointer ? 0 : 16,
    glyphMargin: false,
    folding: true,
    foldingStrategy: "auto",
    foldingMaximumRegions: 5000,
    // They show on hover, so touch only loses their column (the menu folds).
    showFoldingControls: finePointer ? "mouseover" : "never",
    ...(narrow ? { scrollbar: { verticalScrollbarSize: 8 } } : undefined),
    // Wrapped, not scrolled sideways: on a phone a posting's amount sits
    // past the edge, and the amounts are what a ledger is read for.
    wordWrap: splitsAmounts ? "bounded" : "on",
    wordWrapColumn: WRAP_IN_PADDING,
    // Only at a space. Monaco also breaks after "." and ",", which left
    // "132." on one line and "93 USD", a whole other amount, on the next.
    wordWrapBreakAfterCharacters: " \t",
    wordWrapBreakBeforeCharacters: "",
    // A wrapped posting continues indented under itself, so its amount
    // never reads as a new line at column 0.
    wrappingIndent: "deepIndent",
    // Ledger text at a reading size beside the 14–16px interface; larger
    // where it is read by touch, and 16px on a phone. (Wherever a finger
    // edits, the input itself is 16px: style.css.)
    fontSize: phone ? 16 : finePointer ? 13 : 14,
    lineHeight: phone ? 24 : finePointer ? 20 : 22,
    automaticLayout: true,
    // The caret's mark in the scrollbar read as a stray dash at the end.
    hideCursorInOverviewRuler: true,
    ...(language === "beancount" ? beancountSuggestOptions : undefined),
    // A suggestion is picked with a finger, or a pointer, as any list is.
    suggestLineHeight: finePointer ? 26 : 44,
    suggestFontSize: finePointer ? 13 : 16,
  };
  return { options, watchWidth };
}
