import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { usePostingWrap } from "../use-posting-wrap";

const monaco = { editor: { EditorOption: { fontInfo: 59 } } } as never;

/** An editor on `lines`, in a font that draws a wide character `wide` px. */
function postingModel(lines: string[], wide = () => 13) {
  return {
    getModel: () => ({
      getLanguageId: () => "beancount",
      getLinesContent: () => lines,
      getOptions: () => ({ tabSize: 2 }),
    }),
    getOption: (option: number) =>
      option === 59
        ? {
            typicalHalfwidthCharacterWidth: 8,
            typicalFullwidthCharacterWidth: wide(),
          }
        : undefined,
  };
}

describe("usePostingWrap", () => {
  it("never leaves an aligned posting's currency alone on a line", () => {
    const { result } = renderHook(() => usePostingWrap("beancount"));
    let columns = 80;
    let relayout = () => {};
    const editor = {
      ...postingModel(["  Assets:Cash".padEnd(49) + "-183649.42 USD"]),
      getLayoutInfo: () => ({ viewportColumn: columns }),
      onDidLayoutChange: (listener: () => void) => {
        relayout = listener;
      },
    };
    act(() => result.current.watchWidth(editor as never, monaco));
    const wrapAt = (width: number) => {
      columns = width;
      act(() => relayout());
      const { wordWrap, wordWrapColumn } = result.current.wrapOptions;
      return wordWrap === "bounded" ? wordWrapColumn : width;
    };
    // The amount ends at column 59 and the line at 63.
    expect(wrapAt(80)).toBe(80);
    expect(wrapAt(63)).toBe(63);
    for (const width of [62, 61, 60, 59]) expect(wrapAt(width)).toBe(48);
    expect(wrapAt(58)).toBe(58);
    expect(wrapAt(35)).toBe(35);
  });

  it.each([
    [36, "  Assets:Cash              -60.00 USD", "bounded"],
    [38, "  Assets:Cash                -60.00 USD", "bounded"],
    [40, "  Assets:Cash                  -60.00 USD", "bounded"],
    [33, "  Assets:US:BofA:Checking".padEnd(50) + "-3490.52 VACHR", "on"],
  ] as const)("protects the posting at %s columns", (columns, line, wrap) => {
    const { result } = renderHook(() => usePostingWrap("beancount"));
    const editor = {
      ...postingModel([line]),
      getLayoutInfo: () => ({ viewportColumn: columns }),
    };
    act(() => result.current.watchWidth(editor as never, monaco));
    expect(result.current.wrapOptions.wordWrap).toBe(wrap);
    if (wrap === "on") {
      expect(result.current.wrapOptions.wrappingIndent).toBe("same");
    }
  });

  it("rechecks the posting when the model content changes", async () => {
    const { result } = renderHook(() => usePostingWrap("beancount"));
    const lines = ["  Assets:Cash -60.00 USD"];
    let changed = () => {};
    const editor = {
      ...postingModel(lines),
      getLayoutInfo: () => ({ viewportColumn: 38 }),
      onDidChangeModelContent: (listener: () => void) => {
        changed = listener;
      },
    };
    act(() => result.current.watchWidth(editor as never, monaco));
    expect(result.current.wrapOptions.wordWrap).toBe("on");
    lines[0] = "  Assets:Cash                -60.00 USD";
    await act(async () => {
      changed();
      await new Promise(requestAnimationFrame);
    });
    expect(result.current.wrapOptions.wordWrap).toBe("bounded");
  });

  it("follows the width the font gives a wide character", () => {
    const { result } = renderHook(() => usePostingWrap("beancount"));
    let wide = 16;
    let relayout = () => {};
    const line = "  Expenses:Food:커피전문점".padEnd(48) + "502.82 USD";
    const editor = {
      ...postingModel([line], () => wide),
      getLayoutInfo: () => ({ viewportColumn: 60 }),
      onDidLayoutChange: (listener: () => void) => {
        relayout = listener;
      },
    };
    // The number starts at column 53, then at 51.1 in the other font.
    act(() => result.current.watchWidth(editor as never, monaco));
    expect(result.current.wrapOptions.wordWrapColumn).toBe(52);
    wide = 13;
    act(() => relayout());
    expect(result.current.wrapOptions.wordWrapColumn).toBe(51);
  });

  it("never wraps a ledger beside a Chinese character, but does prose", () => {
    const optionsFor = (language: string) =>
      renderHook(() => usePostingWrap(language)).result.current.wrapOptions;
    expect(optionsFor("beancount").wordBreak).toBe("keepAll");
    expect(optionsFor("markdown").wordBreak).toBeUndefined();
  });
});
