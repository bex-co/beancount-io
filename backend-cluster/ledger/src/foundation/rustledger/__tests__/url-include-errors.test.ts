import type { BeancountError } from "@rustledger/wasm";
import {
  locateIncludeAndPluginErrors,
  reportUrlIncludes,
} from "../url-include-errors";

/**
 * Engine-shaped errors, captured live from `@rustledger/wasm` 0.21.0: a URL
 * include is joined to the including file's directory, its `//` normalized to
 * `/`, and the result reported missing with no source location.
 */
function readFailure(path: string): BeancountError {
  return {
    message: `failed to read file ${path}: file not found in virtual filesystem: ${path}`,
    code: "LOAD",
    phase: "parse",
    hint: null,
    file: null,
    line: null,
    column: null,
    end_line: null,
    end_column: null,
    severity: "error",
  };
}

const ORIGINS = ["https://beancount.io"];
const UNAVAILABLE =
  "managed price source is unavailable; no validated price feed could be fetched yet (see the ledger's managed price status)";
const notAllowed = (detail: string): string =>
  `not an allowed managed price source (${detail}); include targets must be paths inside the ledger repository or an allowed managed price URL`;
/** A scheme followed by a single slash, e.g. `https:/host`. */
const COLLAPSED_SCHEME = /[a-z]:\/(?!\/)/iu;

describe("reportUrlIncludes", () => {
  it("quotes a URL include as written and points at its line", () => {
    const files = {
      "main.bean":
        '2020-01-01 open Assets:Cash USD\ninclude "https://beancount.io/prices/BTC-USD"\n',
    };
    const [error] = reportUrlIncludes(
      [readFailure("https:/beancount.io/prices/BTC-USD")],
      files,
      "main.bean",
      ORIGINS,
    );

    expect(error).toEqual({
      ...readFailure("https:/beancount.io/prices/BTC-USD"),
      message: `include "https://beancount.io/prices/BTC-USD": ${UNAVAILABLE}`,
      file: "main.bean",
      line: 2,
    });
    expect(COLLAPSED_SCHEME.test(error.message)).toBe(false);
  });

  it("matches a URL included from a nested file under the engine's joined path", () => {
    const files = {
      "main.bean": 'include "books/prices.bean"\n',
      "books/prices.bean": 'include "s3://bucket/prices.bean"\n',
    };
    const [error] = reportUrlIncludes(
      [readFailure("books/s3:/bucket/prices.bean")],
      files,
      "main.bean",
      ORIGINS,
    );

    expect([error.message, error.file, error.line]).toEqual([
      `include "s3://bucket/prices.bean": ${notAllowed("origin s3://bucket is not an allowed managed price source")}`,
      "books/prices.bean",
      1,
    ]);
  });

  // w21/189: a missing plain include read "failed to read file X: file not
  // found in virtual filesystem: X", with no file or line.
  it("locates a missing repository include and quotes it as written", () => {
    const files = {
      "main.bean":
        '2020-01-01 open Assets:Cash USD\ninclude "qa-missing.bean"\n',
    };
    const [error] = reportUrlIncludes(
      [readFailure("qa-missing.bean")],
      files,
      "main.bean",
      ORIGINS,
    );
    expect([error.message, error.file, error.line]).toEqual([
      "Included file not found: qa-missing.bean",
      "main.bean",
      2,
    ]);
    expect(error.message.includes("virtual filesystem")).toBe(false);
  });

  it("names a nested include as written, not as the engine resolved it", () => {
    const files = {
      "main.bean": 'include "books/jan.bean"\n',
      "books/jan.bean": 'include "../typo.bean"\n',
    };
    const [error] = reportUrlIncludes(
      [readFailure("typo.bean")],
      files,
      "main.bean",
      ORIGINS,
    );
    expect([error.message, error.file, error.line]).toEqual([
      "Included file not found: ../typo.bean",
      "books/jan.bean",
      1,
    ]);
  });

  // w31-routine/662: the engine drops a trailing `/` and reports the path
  // without it, so a key that kept the slash never matched and the raw
  // "virtual filesystem" text went out with no file or line.
  it("locates a missing include written with a trailing slash", () => {
    const out = reportUrlIncludes(
      [readFailure("nope"), readFailure("nope"), readFailure("books/nope")],
      {
        "main.bean":
          'include "nope/"\ninclude "nope"\ninclude "books/a.bean"\n',
        "books/a.bean": 'include "./nope//"\n',
      },
      "main.bean",
      ORIGINS,
    );
    expect(out.map((error) => [error.message, error.file, error.line])).toEqual(
      [
        ["Included file not found: nope/", "main.bean", 1],
        ["Included file not found: nope", "main.bean", 2],
        ["Included file not found: ./nope//", "books/a.bean", 1],
      ],
    );
    for (const error of out) {
      expect(error.message).not.toContain("virtual filesystem");
    }
  });

  it("names the glob to write for an include of a folder", () => {
    const files = {
      "main.bean": 'include "2026/"\ninclude "books"\n',
      "2026/a.bean": "",
      "books/b.beancount": 'include "../2026/"\n',
    };
    const out = reportUrlIncludes(
      [readFailure("2026"), readFailure("books")],
      files,
      "main.bean",
      ORIGINS,
    );
    expect(
      out.map((error) => [error.message, error.hint, error.file, error.line]),
    ).toEqual([
      [
        'include "2026/" names a folder; include its files with a glob such as "2026/*.bean"',
        'Write include "2026/*.bean" in its place, or remove the include line.',
        "main.bean",
        1,
      ],
      [
        'include "books" names a folder; include its files with a glob such as "books/*.beancount"',
        'Write include "books/*.beancount" in its place, or remove the include line.',
        "main.bean",
        2,
      ],
    ]);
  });

  it("gives a managed price URL with a trailing slash the URL wording, at its line", () => {
    const [error] = reportUrlIncludes(
      [readFailure("https:/beancount.io/prices/BTC-USD")],
      {
        "main.bean":
          '2020-01-01 open Assets:Cash USD\ninclude "https://beancount.io/prices/BTC-USD/"\n',
      },
      "main.bean",
      ORIGINS,
    );
    expect([error.message, error.file, error.line]).toEqual([
      `include "https://beancount.io/prices/BTC-USD/": ${notAllowed("the path must be /prices/<ALIAS> (letters, digits, . _ -)")}`,
      "main.bean",
      2,
    ]);
    expect(error.message).not.toContain("virtual filesystem");
    expect(COLLAPSED_SCHEME.test(error.message)).toBe(false);
  });

  it("leaves other errors, and a missing file nothing includes, untouched", () => {
    const other = { ...readFailure("x"), code: "E1001", message: "other" };
    const stray = readFailure("not-included.bean");
    const files = { "main.bean": 'include "typo.bean"\n' };
    const out = reportUrlIncludes([other, stray], files, "main.bean", ORIGINS);

    expect(out[0]).toBe(other);
    expect(out[1]).toBe(stray);
  });

  it("returns the engine's errors as they are when nothing is included", () => {
    const errors = [readFailure("typo.bean")];
    expect(
      reportUrlIncludes(errors, { "main.bean": "" }, "main.bean", ORIGINS),
    ).toBe(errors);
  });

  it("says why a URL on an allowed origin is still not a managed price source", () => {
    const files = {
      "main.bean":
        'include "https://beancount.io/prices/BTC-USD?from=2026-01-01"\ninclude "https://beancount.io/catalog"\n',
    };
    const out = reportUrlIncludes(
      [
        readFailure("https:/beancount.io/prices/BTC-USD?from=2026-01-01"),
        readFailure("https:/beancount.io/catalog"),
      ],
      files,
      "main.bean",
      ORIGINS,
    );
    expect(out.map((error) => error.message)).toEqual([
      `include "https://beancount.io/prices/BTC-USD?from=2026-01-01": ${notAllowed("a managed price URL must not carry a query string or fragment")}`,
      `include "https://beancount.io/catalog": ${notAllowed("the path must be /prices/<ALIAS> (letters, digits, . _ -)")}`,
    ]);
  });

  // w21/772: every error for a target went to its first include in the
  // repository, so a second include was never pointed to, and a file the
  // ledger does not read could be blamed.
  it("gives each include of a missing file its own error", () => {
    const twice = reportUrlIncludes(
      [readFailure("qa-missing.bean"), readFailure("qa-missing.bean")],
      { "main.bean": 'include "qa-missing.bean"\ninclude "qa-missing.bean"\n' },
      "main.bean",
      ORIGINS,
    );
    expect(twice.map((error) => [error.file, error.line])).toEqual([
      ["main.bean", 1],
      ["main.bean", 2],
    ]);
    const nested = reportUrlIncludes(
      [readFailure("qa-missing.bean"), readFailure("qa-missing.bean")],
      {
        "main.bean": 'include "sub.bean"\ninclude "qa-missing.bean"\n',
        "sub.bean": '2020-01-01 open Assets:Cash\ninclude "qa-missing.bean"\n',
      },
      "main.bean",
      ORIGINS,
    );
    expect(nested.map((error) => [error.file, error.line]).sort()).toEqual([
      ["main.bean", 2],
      ["sub.bean", 2],
    ]);
  });

  it("never blames a file the ledger does not read", () => {
    const [error] = reportUrlIncludes(
      [readFailure("qa-missing.bean")],
      {
        "archive/old.bean": 'include "../qa-missing.bean"\n',
        "main.bean": '2020-01-01 open Assets:Cash\ninclude "qa-missing.bean"\n',
      },
      "main.bean",
      ORIGINS,
    );
    expect([error.file, error.line]).toEqual(["main.bean", 2]);
  });

  it("reports every URL as disallowed when managed prices are disabled", () => {
    const files = {
      "main.bean": 'include "https://beancount.io/prices/BTC-USD"\n',
    };
    const [error] = reportUrlIncludes(
      [readFailure("https:/beancount.io/prices/BTC-USD")],
      files,
      "main.bean",
      [],
    );
    expect(error.message).toBe(
      `include "https://beancount.io/prices/BTC-USD": ${notAllowed("managed price includes are disabled on this server")}`,
    );
  });

  // w31-routine/553: `include"..."` without whitespace and escaped paths must
  // locate missing-file and URL errors instead of leaking virtual-filesystem text.
  it('locates missing repository, URL, and escaped includes written without whitespace (`include"..."`)', () => {
    const files = {
      "main.bean": [
        "2020-01-01 open Assets:Cash USD",
        'include"qa-missing.bean"',
        'include"https://beancount.io/prices/BTC-USD"',
        'include"odd\\"missing.bean"',
        "",
      ].join("\n"),
    };
    const out = reportUrlIncludes(
      [
        readFailure("qa-missing.bean"),
        readFailure("https:/beancount.io/prices/BTC-USD"),
        readFailure('odd"missing.bean'),
      ],
      files,
      "main.bean",
      ORIGINS,
    );
    expect(out.map((e) => [e.message, e.file, e.line])).toEqual([
      ["Included file not found: qa-missing.bean", "main.bean", 2],
      [
        `include "https://beancount.io/prices/BTC-USD": ${UNAVAILABLE}`,
        "main.bean",
        3,
      ],
      ['Included file not found: odd"missing.bean', "main.bean", 4],
    ]);
    for (const error of out) {
      expect(error.message).not.toContain("virtual filesystem");
    }
  });
});

// w21/773: a glob matching nothing, a file included twice and a Python plugin
// came with no file or line, so their rows could not be opened.
describe("locateIncludeAndPluginErrors", () => {
  const engine = (message: string, code = "LOAD"): BeancountError => ({
    ...readFailure("x"),
    code,
    message,
  });
  const place = (error: BeancountError) => [error.file, error.line];

  it("puts an unmatched glob on its include", () => {
    const [error] = locateIncludeAndPluginErrors(
      [engine('include pattern "qa20261020/*.bean" does not match any files')],
      { "main.bean": 'include "qa20261020/*.bean"\n' },
      "main.bean",
    );
    expect(place(error!)).toEqual(["main.bean", 1]);
  });

  it("puts a file included twice on its second include", () => {
    const [error] = locateIncludeAndPluginErrors(
      [engine('Duplicate filename parsed: "sub.bean"')],
      {
        "main.bean":
          '2020-01-01 open Assets:Cash\ninclude "sub.bean"\ninclude "sub.bean"\n',
        "sub.bean": "",
      },
      "main.bean",
    );
    expect(place(error!)).toEqual(["main.bean", 3]);
  });

  it("puts a file included again with a trailing slash on that include", () => {
    const [error] = locateIncludeAndPluginErrors(
      [engine('Duplicate filename parsed: "sub.bean"')],
      {
        "main.bean": 'include "sub.bean"\ninclude "sub.bean/"\n',
        "sub.bean": "",
      },
      "main.bean",
    );
    expect(place(error!)).toEqual(["main.bean", 2]);
  });

  // w31-routine/460: the engine words a cycle with its chain after the name,
  // so the duplicate pattern never matched it, and a cycle back to the entry
  // point has no second include of that file. Messages as the live engine
  // writes them.
  describe("an include cycle, on the include that closes it", () => {
    const cycle = (repeated: string, chain: string) =>
      engine(
        `Duplicate filename parsed: "${repeated}" (include cycle: ${chain})`,
      );
    const places = (errors: BeancountError[], files: Record<string, string>) =>
      locateIncludeAndPluginErrors(errors, files, "main.bean").map(place);

    it("between two files", () => {
      const error = cycle(
        "qa/cyc/a.bean",
        "main.bean -> qa/cyc/a.bean -> qa/cyc/b.bean -> qa/cyc/a.bean",
      );
      const [placed] = locateIncludeAndPluginErrors(
        [error],
        {
          "main.bean":
            'option "operating_currency" "USD"\ninclude "qa/cyc/a.bean"\n',
          "qa/cyc/a.bean": 'include "b.bean"\n',
          "qa/cyc/b.bean": '\ninclude "a.bean"\n',
        },
        "main.bean",
      );
      expect(place(placed!)).toEqual(["qa/cyc/b.bean", 2]);
      expect(placed!.message).toBe(error.message);
    });

    it("back to the entry point", () => {
      expect(
        places(
          [cycle("main.bean", "main.bean -> qa/cyc/m.bean -> main.bean")],
          {
            "main.bean": 'include "qa/cyc/m.bean"\n',
            "qa/cyc/m.bean": '\ninclude "../../main.bean"\n',
          },
        ),
      ).toEqual([["qa/cyc/m.bean", 2]]);
    });

    it("of the entry point including itself", () => {
      expect(
        places([cycle("main.bean", "main.bean -> main.bean")], {
          "main.bean": 'option "title" "T"\ninclude "./main.bean"\n',
        }),
      ).toEqual([["main.bean", 2]]);
    });

    it("of a file including itself, each include its own error", () => {
      const error = cycle("a.bean", "main.bean -> a.bean -> a.bean");
      expect(
        places([error, error], {
          "main.bean": 'include "a.bean"\n',
          "a.bean": '\ninclude "a.bean"\ninclude "./a.bean"\n',
        }),
      ).toEqual([
        ["a.bean", 2],
        ["a.bean", 3],
      ]);
    });

    it("through a glob", () => {
      expect(
        places([cycle("sub/a.bean", "main.bean -> sub/a.bean -> sub/a.bean")], {
          "main.bean": 'include "sub/*.bean"\n',
          "sub/a.bean": '\ninclude "*.bean"\n',
        }),
      ).toEqual([["sub/a.bean", 2]]);
    });

    it("named in a chain whose paths hold an arrow", () => {
      expect(
        places(
          [
            cycle(
              "x -> y.bean",
              "main.bean -> y.bean -> x -> y.bean -> x -> y.bean",
            ),
          ],
          {
            "main.bean": 'include "y.bean"\n',
            "x -> y.bean": '\ninclude "x -> y.bean"\n',
            "y.bean": 'include "x -> y.bean"\n',
          },
        ),
      ).toEqual([["x -> y.bean", 2]]);
    });

    it("beside a plain duplicate, which keeps its second include", () => {
      expect(
        places(
          [
            cycle("a.bean", "main.bean -> a.bean -> c.bean -> a.bean"),
            engine('Duplicate filename parsed: "c.bean"'),
          ],
          {
            "main.bean": 'include "a.bean"\ninclude "b.bean"\n',
            "a.bean": 'include "c.bean"\n',
            "b.bean": 'include "c.bean"\n',
            "c.bean": '\ninclude "a.bean"\n',
          },
        ),
      ).toEqual([
        ["c.bean", 2],
        ["b.bean", 1],
      ]);
    });
  });

  it("puts a Python plugin on its plugin line in the entry point", () => {
    const [error] = locateIncludeAndPluginErrors(
      [
        engine(
          'Python plugin "my_plugins.custom" requires the python-plugins feature',
          "E8005",
        ),
      ],
      {
        "main.bean":
          '2020-01-01 open Assets:Cash\nplugin "my_plugins.custom"\n',
      },
      "main.bean",
    );
    expect(place(error!)).toEqual(["main.bean", 2]);
  });

  // w31-routine/237: a config written over several lines, after strings that span
  // lines and hold plugin text.
  it("puts a plugin written over several lines on its first line", () => {
    const [error] = locateIncludeAndPluginErrors(
      [
        engine(
          'Python plugin "my_plugins.custom" requires the python-plugins feature',
          "E8005",
        ),
      ],
      {
        "main.bean": [
          '2020-01-01 custom "memo" "',
          'plugin ""',
          '"',
          'plugin "my_plugins.custom" "{',
          "  'key': 'value',",
          '}"',
        ].join("\n"),
      },
      "main.bean",
    );
    expect(place(error!)).toEqual(["main.bean", 4]);
  });

  // w1/208: an unknown bare plugin name had no line to open.
  it("puts an unknown bare plugin on its plugin line in the entry point", () => {
    const [error] = locateIncludeAndPluginErrors(
      [engine('Plugin not found: "noduplicate"', "E8001")],
      {
        "main.bean": '2020-01-01 open Assets:Cash\nplugin "noduplicate"\n',
      },
      "main.bean",
    );
    expect(place(error!)).toEqual(["main.bean", 2]);
  });

  it("leaves a located error, and one it cannot place, as it is", () => {
    const located = {
      ...engine('Duplicate filename parsed: "a.bean"'),
      file: "x.bean",
      line: 4,
    };
    const unplaced = engine(
      'include pattern "nowhere/*.bean" does not match any files',
    );
    const out = locateIncludeAndPluginErrors(
      [located, unplaced],
      { "main.bean": "" },
      "main.bean",
    );
    expect(out).toEqual([located, unplaced]);
  });

  // w31-routine/553: unmatched globs, duplicates, and cycles written `include"..."`.
  it('locates unmatched globs, duplicates, and cycles written without whitespace (`include"..."`)', () => {
    const [globError] = locateIncludeAndPluginErrors(
      [engine('include pattern "qa20261020/*.bean" does not match any files')],
      { "main.bean": 'include"qa20261020/*.bean"\n' },
      "main.bean",
    );
    expect(place(globError!)).toEqual(["main.bean", 1]);

    const [dupError] = locateIncludeAndPluginErrors(
      [engine('Duplicate filename parsed: "sub.bean"')],
      {
        "main.bean": 'include"sub.bean"\ninclude"sub.bean"\n',
        "sub.bean": "",
      },
      "main.bean",
    );
    expect(place(dupError!)).toEqual(["main.bean", 2]);

    const [cycleError] = locateIncludeAndPluginErrors(
      [
        engine(
          'Duplicate filename parsed: "a.bean" (include cycle: main.bean -> a.bean -> a.bean)',
        ),
      ],
      {
        "main.bean": 'include"a.bean"\n',
        "a.bean": '\ninclude"a.bean"\n',
      },
      "main.bean",
    );
    expect(place(cycleError!)).toEqual(["a.bean", 2]);
  });
});
