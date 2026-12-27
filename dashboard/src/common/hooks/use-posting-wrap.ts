import { useCallback, useState } from "react";
import type * as monaco from "monaco-editor";
import {
  choosePostingWrap,
  defaultPostingWrap,
  readPostingColumns,
} from "@/common/lib/editor/posting-wrap";

/**
 * How an editor wraps ledger text, so that an amount is never cut and keeps
 * its currency beside it. Spread `wrapOptions` into the editor's options and
 * call `watchWidth` when it mounts.
 */
export function usePostingWrap(language: string) {
  const [wrap, setWrap] = useState(defaultPostingWrap);

  const watchWidth = useCallback(
    (editor: monaco.editor.IStandaloneCodeEditor, api: typeof monaco) => {
      let postings: ReturnType<typeof readPostingColumns> | undefined;
      let wideColumns: number | undefined;
      let frame: number | undefined;
      const measure = () => {
        const columns = editor.getLayoutInfo?.().viewportColumn;
        const model = editor.getModel?.();
        let next = defaultPostingWrap;
        if (columns && model?.getLanguageId?.() === "beancount") {
          const { tabSize } = model.getOptions();
          const font = editor.getOption(api.editor.EditorOption.fontInfo);
          // As Monaco has it. It changes with the font size, at a phone's width.
          const wide =
            font.typicalFullwidthCharacterWidth /
            font.typicalHalfwidthCharacterWidth;
          if (wide !== wideColumns) postings = undefined;
          wideColumns = wide;
          postings ??= readPostingColumns(
            model.getLinesContent(),
            tabSize,
            wide,
          );
          next = choosePostingWrap(columns, postings, tabSize);
        }
        setWrap((current) =>
          current.wordWrap === next.wordWrap &&
          current.wordWrapColumn === next.wordWrapColumn &&
          current.wrappingIndent === next.wrappingIndent
            ? current
            : next,
        );
      };
      const invalidate = () => {
        postings = undefined;
        if (frame !== undefined) return;
        frame = requestAnimationFrame(() => {
          frame = undefined;
          measure();
        });
      };
      measure();
      const listeners = [
        editor.onDidLayoutChange?.(measure),
        editor.onDidChangeModelContent?.(invalidate),
        editor.onDidChangeModel?.(invalidate),
        editor.onDidChangeModelLanguage?.(invalidate),
        editor.onDidChangeModelOptions?.(invalidate),
      ];
      editor.onDidDispose?.(() => {
        if (frame !== undefined) cancelAnimationFrame(frame);
        for (const listener of listeners) listener?.dispose();
      });
    },
    [],
  );

  const wrapOptions: monaco.editor.IStandaloneEditorConstructionOptions = {
    ...wrap,
    // Only at a space. Monaco also breaks after "." and ",", which left
    // "132." on one line and "93 USD", a whole other amount, on the next.
    wordWrapBreakAfterCharacters: " \t",
    wordWrapBreakBeforeCharacters: "",
    // Monaco also breaks beside a Chinese character or a kana, which cut
    // `Expenses:Food:餐饮` in two and left "USD" alone (w23-routine/580).
    ...(language === "beancount" ? { wordBreak: "keepAll" } : undefined),
  };
  return { wrapOptions, watchWidth };
}
