import {
  MAX_PLUGIN_DECLARATIONS,
  MAX_PLUGIN_PASSES,
  withPluginDeclarationsCapped,
} from "../plugin-declarations";
import { scanDirectives } from "../plugins/collect-plugins";

/**
 * Every `plugin` line is a pass over the whole stream, native ones in the
 * engine for every file it loads. The engine and the Fava plugins read the
 * same files, each declaration past the limits emptied in place.
 */
const NATIVE = 'plugin "beancount.plugins.auto_accounts"';
const FAVA = 'plugin "fava.plugins.link_documents"';
const OPEN = "2026-01-01 open Assets:Cash";
const repeat = (line: string, count: number) =>
  Array.from({ length: count }, () => line);
const declared = (source: string) =>
  scanDirectives(source).plugins.map(({ name, line }) => [name, line]);

describe("withPluginDeclarationsCapped", () => {
  it(`returns a ledger of ${MAX_PLUGIN_DECLARATIONS} declarations across its files as it is`, () => {
    const files = {
      "main.bean": [
        ...repeat(NATIVE, MAX_PLUGIN_DECLARATIONS / 2),
        'include "more.bean"',
        OPEN,
        "",
      ].join("\n"),
      "more.bean": [...repeat(NATIVE, MAX_PLUGIN_DECLARATIONS / 2), ""].join(
        "\n",
      ),
    };
    const capped = withPluginDeclarationsCapped(files, "main.bean");
    expect(capped.files).toBe(files);
    expect(capped.error).toBeUndefined();

    // The four Fava plugins run here and a dozen of the engine's.
    const handled = [
      'plugin "fava.plugins.amortize_over"',
      'plugin "fava.plugins.forecast"',
      FAVA,
      'plugin "fava.plugins.tag_discovered_documents"',
    ];
    const usual = {
      "main.bean": [...handled, ...repeat(NATIVE, 12), OPEN, ""].join("\n"),
    };
    expect(withPluginDeclarationsCapped(usual, "main.bean")).toEqual({
      files: usual,
      error: undefined,
    });
  });

  it("empties each declaration past the limit, in load order, with one error on the first", () => {
    const main = [
      ...repeat(NATIVE, MAX_PLUGIN_DECLARATIONS - 1),
      'include "more.bean"',
      OPEN,
      "",
    ].join("\n");
    const more = [
      NATIVE,
      NATIVE,
      "2026-01-02 open Assets:Bank",
      NATIVE,
      "",
    ].join("\n");
    const files = { "main.bean": main, "more.bean": more };
    const capped = withPluginDeclarationsCapped(files, "main.bean");
    expect(capped.files["main.bean"]).toBe(main);
    expect(capped.files["more.bean"]).toBe(
      [NATIVE, "", "2026-01-02 open Assets:Bank", "", ""].join("\n"),
    );
    expect(capped.error).toMatchObject({
      code: "TS_PLUGIN_PASSES_LIMIT",
      phase: "plugin",
      severity: "error",
      file: "more.bean",
      line: 2,
      message: `Plugin declarations not run: 2. A ledger runs at most ${MAX_PLUGIN_DECLARATIONS} plugin declarations across its files, at most ${MAX_PLUGIN_PASSES} of them Fava plugins.`,
    });
    // The input is left as it was.
    expect(files["more.bean"]).toBe(more);
  });

  it("keeps every other line on its number, a declaration over several lines and line breaks included", () => {
    const config = 'plugin "beancount.plugins.check_commodity" "{\r\n  x\r\n}"';
    const source = [
      "\uFEFF" + NATIVE,
      ...repeat(NATIVE, MAX_PLUGIN_DECLARATIONS - 1),
      config + " ; a comment\r",
      "2026-01-01 open Assets:Cash\r",
      FAVA + "\r",
      "2026-01-02 open Assets:Bank",
      "",
    ].join("\n");
    const { files, error } = withPluginDeclarationsCapped(
      { "main.bean": source },
      "main.bean",
    );
    const lines = files["main.bean"]!.split("\n");
    expect(lines).toHaveLength(source.split("\n").length);
    expect(lines.slice(MAX_PLUGIN_DECLARATIONS)).toEqual([
      "\r",
      "\r",
      "\r",
      "2026-01-01 open Assets:Cash\r",
      "\r",
      "2026-01-02 open Assets:Bank",
      "",
    ]);
    expect(lines[0]).toBe("\uFEFF" + NATIVE);
    expect(error).toMatchObject({ line: MAX_PLUGIN_DECLARATIONS + 1 });
    expect(error!.message).toMatch(/^Plugin declarations not run: 2\./u);
  });

  it("neither counts nor empties `plugin` in a string or a comment", () => {
    const inString = [
      '2026-01-01 note Assets:Cash "held',
      NATIVE,
      'here"',
    ].join("\n");
    const source = [
      `; ${NATIVE}`,
      inString,
      ...repeat(NATIVE, MAX_PLUGIN_DECLARATIONS),
      "",
    ].join("\n");
    const capped = withPluginDeclarationsCapped(
      { "main.bean": source },
      "main.bean",
    );
    expect(capped.files["main.bean"]).toBe(source);
    expect(capped.error).toBeUndefined();

    const over = withPluginDeclarationsCapped(
      { "main.bean": `${source}${NATIVE}\n` },
      "main.bean",
    );
    expect(over.files["main.bean"]).toBe(`${source}\n`);
    expect(over.error).toMatchObject({ line: source.split("\n").length });
  });

  it(`runs at most ${MAX_PLUGIN_PASSES} Fava plugins, and the native ones after them`, () => {
    const source = [
      ...repeat(FAVA, MAX_PLUGIN_PASSES + 5),
      ...repeat(NATIVE, 10),
      OPEN,
      "",
    ].join("\n");
    const { files, error } = withPluginDeclarationsCapped(
      { "main.bean": source },
      "main.bean",
    );
    expect(declared(files["main.bean"]!)).toEqual([
      ...Array.from({ length: MAX_PLUGIN_PASSES }, (_, at) => [
        "fava.plugins.link_documents",
        at + 1,
      ]),
      ...Array.from({ length: 10 }, (_, at) => [
        "beancount.plugins.auto_accounts",
        MAX_PLUGIN_PASSES + 6 + at,
      ]),
    ]);
    expect(error).toMatchObject({ line: MAX_PLUGIN_PASSES + 1 });
    expect(error!.message).toMatch(/^Plugin declarations not run: 5\./u);
  });

  it("counts a Fava plugin of an included file, which only the engine reads, as any other", () => {
    const files = {
      "main.bean": ['include "more.bean"', OPEN, ""].join("\n"),
      "more.bean": [...repeat(FAVA, MAX_PLUGIN_DECLARATIONS + 1), ""].join(
        "\n",
      ),
    };
    const { error } = withPluginDeclarationsCapped(files, "main.bean");
    expect(error).toMatchObject({
      file: "more.bean",
      line: MAX_PLUGIN_DECLARATIONS + 1,
    });
    expect(error!.message).toMatch(/^Plugin declarations not run: 1\./u);
  });

  it("leaves a file the entry point does not load alone", () => {
    const files = {
      "main.bean": [OPEN, ""].join("\n"),
      "other.bean": [...repeat(NATIVE, 2 * MAX_PLUGIN_DECLARATIONS), ""].join(
        "\n",
      ),
    };
    const capped = withPluginDeclarationsCapped(files, "main.bean");
    expect(capped.files).toBe(files);
    expect(capped.error).toBeUndefined();
  });

  it("gives the same files on every read, and takes capped files as they are", () => {
    const files = {
      "main.bean": [...repeat(NATIVE, 2 * MAX_PLUGIN_DECLARATIONS), ""].join(
        "\n",
      ),
    };
    const first = withPluginDeclarationsCapped(files, "main.bean");
    expect(withPluginDeclarationsCapped(files, "main.bean")).toBe(first);
    const again = withPluginDeclarationsCapped(first.files, "main.bean");
    expect(again.files).toBe(first.files);
    expect(again.error).toBeUndefined();
  });
});
