import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useFileEditorOptions } from "../use-file-editor-options";

const { matchMedia } = window;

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

/** The options on a device: its width, and whether it has a mouse. */
function optionsOn(width: number, mouse: boolean, language = "beancount") {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("pointer")
      ? mouse
      : width <= Number(/max-width: (\d+)px/.exec(query)?.[1]),
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  return renderHook(() => useFileEditorOptions(language)).result.current
    .options;
}

afterEach(() => {
  window.matchMedia = matchMedia;
});

describe("useFileEditorOptions", () => {
  it("gives a phone's width to 16px text, which Safari does not zoom to", () => {
    expect(optionsOn(390, false)).toMatchObject({
      fontSize: 16,
      lineNumbers: "off",
      lineDecorationsWidth: 0,
      showFoldingControls: "never",
    });
  });

  it("keeps the numbers off the text where no fold controls part them", () => {
    expect(optionsOn(768, false)).toMatchObject({
      fontSize: 14,
      lineNumbers: "on",
      showFoldingControls: "never",
      lineDecorationsWidth: 16,
    });
    expect(optionsOn(1440, true)).toMatchObject({
      lineNumbers: "on",
      showFoldingControls: "mouseover",
      lineDecorationsWidth: 0,
    });
  });

  it("never leaves an aligned posting's currency alone on a line", () => {
    const { result } = renderHook(() => useFileEditorOptions("beancount"));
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
      const { wordWrap, wordWrapColumn } = result.current.options;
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
    const { result } = renderHook(() => useFileEditorOptions("beancount"));
    const editor = {
      ...postingModel([line]),
      getLayoutInfo: () => ({ viewportColumn: columns }),
    };
    act(() => result.current.watchWidth(editor as never, monaco));
    expect(result.current.options.wordWrap).toBe(wrap);
    if (wrap === "on") {
      expect(result.current.options.wrappingIndent).toBe("same");
    }
  });

  it("rechecks the posting when the model content changes", async () => {
    const { result } = renderHook(() => useFileEditorOptions("beancount"));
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
    expect(result.current.options.wordWrap).toBe("on");
    lines[0] = "  Assets:Cash                -60.00 USD";
    await act(async () => {
      changed();
      await new Promise(requestAnimationFrame);
    });
    expect(result.current.options.wordWrap).toBe("bounded");
  });

  it("follows the width the font gives a wide character", () => {
    const { result } = renderHook(() => useFileEditorOptions("beancount"));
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
    expect(result.current.options.wordWrapColumn).toBe(52);
    wide = 13;
    act(() => relayout());
    expect(result.current.options.wordWrapColumn).toBe(51);
  });

  it("never wraps a ledger beside a Chinese character, but does prose", () => {
    expect(optionsOn(390, false).wordBreak).toBe("keepAll");
    expect(optionsOn(390, false, "markdown").wordBreak).toBeUndefined();
  });

  it("wraps only at spaces, so never inside an amount", () => {
    // Monaco breaks after "." and "," by default: "132." then "93 USD".
    for (const [width, mouse] of [
      [390, false],
      [600, false],
      [768, false],
      [1440, true],
    ] as const) {
      expect(optionsOn(width, mouse)).toMatchObject({
        wordWrapBreakAfterCharacters: " \t",
        wordWrapBreakBeforeCharacters: "",
      });
    }
  });

  it("makes suggestions finger-sized on touch", () => {
    expect(optionsOn(768, false).suggestLineHeight).toBe(44);
    expect(optionsOn(1440, true).suggestLineHeight).toBe(26);
  });

  it("completes ledger names only in Beancount files", () => {
    expect(optionsOn(1440, true).wordBasedSuggestions).toBe("off");
    expect(
      optionsOn(1440, true, "markdown").wordBasedSuggestions,
    ).toBeUndefined();
  });
});
