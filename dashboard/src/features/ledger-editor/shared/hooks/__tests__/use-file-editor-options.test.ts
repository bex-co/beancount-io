import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useFileEditorOptions } from "../use-file-editor-options";

const { matchMedia } = window;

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
      getLayoutInfo: () => ({ viewportColumn: columns }),
      onDidLayoutChange: (listener: () => void) => {
        relayout = listener;
      },
    };
    act(() => result.current.watchWidth(editor as never));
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
