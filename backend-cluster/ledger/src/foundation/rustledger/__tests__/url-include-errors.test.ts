import type { BeancountError } from "@rustledger/wasm";
import { withGlobIncludesRead } from "../glob-includes";
import * as includeErrors from "../url-include-errors";

/** `locate`, whose errors must each be in a file of the ledger, or in none. */
const inTheLedger =
  <Rest extends unknown[]>(
    locate: (
      errors: BeancountError[],
      files: Readonly<Record<string, string>>,
      ...rest: Rest
    ) => BeancountError[],
  ): typeof locate =>
  (errors, files, ...rest) => {
    const located = locate(errors, files, ...rest);
    for (const { file } of located) {
      if (file !== null) expect(Object.keys(files)).toContain(file);
    }
    return located;
  };
const reportUrlIncludes = inTheLedger(includeErrors.reportUrlIncludes);
const locateIncludeAndPluginErrors = inTheLedger(
  includeErrors.locateIncludeAndPluginErrors,
);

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

  // w23-routine/531: the hint repeated the include as written, so for one in a
  // folder's file, or one with a `./` or `../`, the file it named was refused
  // or left the error as it was.
  describe("the hint names the file to create from the ledger's root", () => {
    const hintFor = (
      file: string,
      target: string,
      engineKey: string,
      others: Record<string, string> = {},
    ) => {
      const [error] = reportUrlIncludes(
        [readFailure(engineKey)],
        {
          ...others,
          ...(file === "main.bean"
            ? {}
            : { "main.bean": `include "${file}"\n` }),
          [file]: `include "${target}"\n`,
        },
        "main.bean",
        ORIGINS,
      );
      expect([error!.message, error!.file, error!.line]).toEqual([
        `Included file not found: ${target}`,
        file,
        1,
      ]);
      return error!.hint;
    };

    it.each([
      ["main.bean", "2026/jan.bean", "2026/jan.bean"],
      ["main.bean", "./prices.bean", "prices.bean"],
      ["main.bean", "/2026/jan.bean", "2026/jan.bean"],
      ["books/index.bean", "2026/jan.bean", "books/2026/jan.bean"],
      ["books/index.bean", "./jan.bean", "books/jan.bean"],
      ["books/index.bean", "../shared.bean", "shared.bean"],
      ["books/index.bean", "/shared.bean", "shared.bean"],
    ])("in %s, %s is %s", (file, target, path) => {
      expect(hintFor(file, target, path)).toBe(
        `Create "${path}", or remove the include line.`,
      );
    });

    it.each([
      ["leaves the ledger", "main.bean", "../x.bean", "../x.bean"],
      [
        "leaves the ledger from a folder",
        "books/index.bean",
        "../../x.bean",
        "../x.bean",
      ],
      ["is the ledger itself", "books/index.bean", "..", "."],
      ["names a folder that is not there", "main.bean", "2026/", "2026"],
      ["is under a file", "main.bean", "main.bean/x.bean", "main.bean/x.bean"],
      ["has a name no new file may have", "main.bean", "a:b.bean", "a:b.bean"],
      [
        "is an existing file but for letter case",
        "main.bean",
        "Prices.bean",
        "Prices.bean",
      ],
      [
        "is in an existing folder but for letter case",
        "main.bean",
        "Txns/feb.bean",
        "Txns/feb.bean",
      ],
    ])(
      "offers no file for an include that %s",
      (_, file, target, engineKey) => {
        expect(
          hintFor(file, target, engineKey, {
            "prices.bean": "",
            "txns/jan.bean": "",
          }),
        ).toBe("Correct or remove the include line.");
      },
    );
  });

  // w23-routine/533: Beancount takes a `\` for a folder separator only on
  // Windows. The engine reads `\\` as `/` everywhere; a single one is an escape.
  describe("an include written with Windows separators", () => {
    const READS =
      '"\\" is a folder separator only on Windows, and Beancount reads ';
    const reported = (
      written: string,
      engineKey: string,
      others: Record<string, string> = {},
      repoPaths?: string[],
    ) => {
      const files = {
        ...others,
        "main.bean": `${others["main.bean"] ?? ""}include "books/index.bean"\n`,
        "books/index.bean": `\ninclude "${written}"\n`,
      };
      const [error] = reportUrlIncludes(
        [readFailure(engineKey)],
        files,
        "main.bean",
        ORIGINS,
        repoPaths && [...Object.keys(files), ...repoPaths],
      );
      expect([error!.file, error!.line]).toEqual(["books/index.bean", 2]);
      return [error!.message, error!.hint];
    };

    it.each([
      ["y\\\\2026.bean", "books/y/2026.bean"],
      ["..\\\\2026.txt", "2026.txt"],
      [".\\\\y/2026.bean", "books/y/2026.bean"],
      ["\\\\2026.bean", "books/2026.bean"],
    ])("names the missing file of %s with a /", (written, path) => {
      expect(reported(written, path)).toEqual([
        `Included file not found: ${written}`,
        `Create "${path}", or remove the include line.`,
      ]);
    });

    it.each([
      ["leaves the ledger", "..\\\\..\\\\x.bean", "../x.bean"],
      ["names a drive", "C:\\\\books\\\\x.bean", "books/C:/books/x.bean"],
      ["ends in one", "y\\\\", "books/y"],
      ["is the ledger's root", "/", "."],
      ["climbs out of the root", "/../x.bean", "../x.bean"],
    ])("offers no file for one that %s", (_, written, engineKey) => {
      expect(reported(written, engineKey)).toEqual([
        `Included file not found: ${written}`,
        "Correct or remove the include line.",
      ]);
    });

    it("writes the glob of a folder with a /", () => {
      expect(
        reported("y\\\\2026", "books/y/2026", { "books/y/2026/a.bean": "" }),
      ).toEqual([
        'include "y\\\\2026" names a folder; include its files with a glob such as "y/2026/*.bean"',
        'Write include "y/2026/*.bean" in its place, or remove the include line.',
      ]);
    });

    it("gives a single one the line that names the file everywhere", () => {
      const there = { "books/y/2026.bean": "" };
      expect(reported("y\\2026.bean", "books/y2026.bean", there)).toEqual([
        "Included file not found: y\\2026.bean",
        `${READS}"\\2" in it as "2". Write include "y/2026.bean" in its place, or remove the include line.`,
      ]);
      expect(reported("y\\2026.bean", "books/y2026.bean")[1]).toBe(
        `${READS}"\\2" in it as "2". Write include "y/2026.bean" in its place and create "books/y/2026.bean", or remove the include line.`,
      );
    });

    it("says what each escape is read as, once", () => {
      expect(
        reported("n\\new\\\\t\\two\\2\\2.bean", "books/n\new/t\two22.bean"),
      ).toEqual([
        "Included file not found: n\\new\\\\t\\two\\2\\2.bean",
        `${READS}"\\n" in it as a line break, "\\t" as a tab and "\\2" as "2". Write include "n/new/t/two/2/2.bean" in its place and create "books/n/new/t/two/2/2.bean", or remove the include line.`,
      ]);
      expect(reported("a\\bank\\food.bean", "books/a\bank\food.bean")[1]).toBe(
        `${READS}"\\b" in it as a backspace and "\\f" as a form feed. Write include "a/bank/food.bean" in its place and create "books/a/bank/food.bean", or remove the include line.`,
      );
    });

    it("asks for no file the repository has but no include reached", () => {
      expect(
        reported("y\\2026.txt", "books/y2026.txt", {}, ["books/y/2026.txt"])[1],
      ).toBe(
        `${READS}"\\2" in it as "2". Write include "y/2026.txt" in its place, or remove the include line.`,
      );
    });

    it("writes the glob of the folder a single one names", () => {
      expect(
        reported("y\\q1", "books/yq1", { "books/y/q1/a.bean": "" })[1],
      ).toBe(
        `${READS}"\\q" in it as "q". Write include "y/q1/*.bean" in its place, or remove the include line.`,
      );
    });

    it("sends no one to include a file the ledger loads already", () => {
      expect(
        reported("y\\2026.bean", "books/y2026.bean", {
          "main.bean": 'include "books/y/2026.bean"\n',
          "books/y/2026.bean": "",
        })[1],
      ).toBe(
        `${READS}"\\2" in it as "2". The ledger already loads "books/y/2026.bean": correct or remove the include line.`,
      );
    });

    it("offers no line for a single one that no `/` mends", () => {
      expect(reported("C:\\me\\x.bean", "books/C:mex.bean")[1]).toBe(
        `${READS}"\\m" in it as "m" and "\\x" as "x". Correct or remove the include line.`,
      );
    });

    it("leaves an escaped quote as it was", () => {
      expect(reported('odd\\"x.bean', 'books/odd"x.bean')).toEqual([
        'Included file not found: odd"x.bean',
        "Correct or remove the include line.",
      ]);
    });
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

  // w23-routine/531
  describe("the hint of an unmatched glob", () => {
    const unmatched = (pattern: string) =>
      engine(`include pattern "${pattern}" does not match any files`);

    it.each([
      ["main.bean", "2026/*.bean", "2026/*.bean"],
      ["main.bean", "./2026/*.bean", "2026/*.bean"],
      ["books/index.bean", "2026/*.bean", "books/2026/*.bean"],
      ["books/index.bean", "../txns/**/[a-m]?.bean", "txns/**/[a-m]?.bean"],
    ])("in %s, %s is %s", (file, target, pattern) => {
      const written = unmatched(target);
      const [error] = locateIncludeAndPluginErrors(
        [written],
        { "main.bean": `include "${file}"\n`, [file]: `include "${target}"\n` },
        "main.bean",
      );
      expect(error).toMatchObject({
        message: written.message,
        hint: `Add a file matching "${pattern}", or remove the include line.`,
        file,
        line: 1,
      });
    });

    it.each([
      ["leaves the ledger", "../2026/*.bean"],
      ["is a URL", "https://beancount.io/*.bean"],
      ["ends in a slash", "2026/*/"],
      ["cannot be read", "2026/[z-a].bean"],
      ["is in an existing folder but for letter case", "Books/2026-*.bean"],
    ])("offers no file for a glob that %s", (_, target) => {
      const [error] = locateIncludeAndPluginErrors(
        [unmatched(target)],
        { "main.bean": `include "${target}"\n`, "books/a.bean": "" },
        "main.bean",
      );
      expect([error!.hint, error!.line]).toEqual([
        "Correct or remove the include line.",
        1,
      ]);
    });

    // w23-routine/533: messages with the pattern as the live engine reads it.
    it.each([
      [
        "y\\\\*.bean",
        "y\\*.bean",
        'Add a file matching "books/y/*.bean", or remove the include line.',
      ],
      [
        "y\\*.bean",
        "y*.bean",
        '"\\" is a folder separator only on Windows, and Beancount reads "\\*" in it as "*". Write include "y/*.bean" in its place and add a file matching "books/y/*.bean", or remove the include line.',
      ],
      [
        "z\\new*.bean",
        "z\new*.bean",
        '"\\" is a folder separator only on Windows, and Beancount reads "\\n" in it as a line break. Write include "z/new*.bean" in its place, or remove the include line.',
      ],
    ])("written %s quotes the line", (written, pattern, hint) => {
      const [error] = locateIncludeAndPluginErrors(
        [unmatched(pattern)],
        {
          "main.bean": 'include "books/index.bean"\n',
          "books/index.bean": `include "${written}"\n`,
          "books/z/new1.bean": "",
        },
        "main.bean",
      );
      expect(error).toMatchObject({
        message: `include pattern "${written}" does not match any files`,
        hint,
        file: "books/index.bean",
        line: 1,
      });
    });

    it("offers no file for a pattern only its folder's name makes", () => {
      const [error] = locateIncludeAndPluginErrors(
        [unmatched("x.bean")],
        {
          "main.bean": 'include "b [[]1]/index.bean"\n',
          "b [1]/index.bean": 'include "x.bean"\n',
        },
        "main.bean",
      );
      expect([...place(error!), error!.hint]).toEqual([
        "b [1]/index.bean",
        1,
        "Correct or remove the include line.",
      ]);
    });

    it("is that of the include that matches nothing, one error each", () => {
      const out = locateIncludeAndPluginErrors(
        [unmatched("txns/*.bean"), unmatched("txns/*.bean")],
        {
          "main.bean":
            'include "txns/*.bean"\ninclude "2025/index.bean"\ninclude "2026/index.bean"\n',
          "txns/a.bean": "",
          "2025/index.bean": 'include "txns/*.bean"\n',
          "2026/index.bean": '\ninclude "txns/*.bean"\n',
        },
        "main.bean",
      );
      expect(out.map((error) => [...place(error), error.hint])).toEqual([
        [
          "2025/index.bean",
          1,
          'Add a file matching "2025/txns/*.bean", or remove the include line.',
        ],
        [
          "2026/index.bean",
          2,
          'Add a file matching "2026/txns/*.bean", or remove the include line.',
        ],
      ]);
    });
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

  it("puts a file included again with a `\\` on that include", () => {
    const [error] = locateIncludeAndPluginErrors(
      [engine('Duplicate filename parsed: "books/2026.bean"')],
      {
        "main.bean":
          'include "books/2026.bean"\ninclude "books\\\\2026.bean"\n',
        "books/2026.bean": "",
      },
      "main.bean",
    );
    expect(place(error!)).toEqual(["main.bean", 2]);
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

  // w23-routine/534: the engine placed a cycle that a glob closes in the list
  // file the service hands it for the glob. Errors as the live engine gives them.
  describe("a file that a glob loads again", () => {
    /** A cycle's error, placed in list file `list`, or at `file` and `line`. */
    const cycle = (
      chain: string,
      [file, line]: readonly [string, number] = ["\0include-glob-0", 2],
    ): BeancountError => ({
      ...engine(
        `Duplicate filename parsed: "${chain.split(" -> ").at(-1)!}" (include cycle: ${chain})`,
        "E0002",
      ),
      hint: "break the cycle by removing one of the includes",
      file,
      line,
      column: 1,
      end_line: line + 1,
      end_column: 1,
    });
    const own = "main.bean -> \0include-glob-0 -> main.bean";
    const located = (
      errors: BeancountError[],
      files: Record<string, string>,
      repoPaths?: string[],
    ) =>
      locateIncludeAndPluginErrors(
        withGlobIncludesRead(errors),
        files,
        "main.bean",
        repoPaths,
      );

    it("is on the glob's include, with a line that loads the rest", () => {
      expect(
        located([cycle(own)], {
          "main.bean": '\n\n\ninclude "*.bean"\n',
          "a.bean": "",
        }),
      ).toEqual([
        {
          ...engine(
            'Duplicate filename parsed: "main.bean" (include cycle: main.bean -> main.bean)',
            "E0002",
          ),
          hint: '"*.bean" includes this file itself. Write include "a.bean" in its place.',
          file: "main.bean",
          line: 4,
          column: 1,
        },
      ]);
    });

    const LINE = "In its place, write";
    it.each<[string, string, string[], string]>([
      [
        "folders below",
        "**/*.bean",
        ["books/a.bean", "books/2026/b.bean"],
        'Write include "*/**/*.bean" in its place.',
      ],
      [
        "folders below and files beside it",
        "**/*.bean",
        ["a.bean", "books/b.bean"],
        `${LINE} include "*/**/*.bean" and an include for each of the other files in this folder.`,
      ],
      [
        "files beside it",
        "*.bean",
        ["a.bean", "b.bean"],
        `${LINE} an include for each of the other files, or move them to "books" and write include "books/*.bean".`,
      ],
      [
        "files beside it, in a ledger that has the folder",
        "./*.bean",
        ["a.bean", "b.bean", "books/2025.bean"],
        `${LINE} an include for each of the other files, or move them to "entries" and write include "./entries/*.bean".`,
      ],
      [
        "a file with a glob's name",
        "*.bean",
        ["x[1].bean"],
        'Write include "x[[]1].bean" in its place.',
      ],
      ["nothing else", "*.bean", [], "Remove the include line."],
    ])("whose hint fits %s", (_, target, others, wayOut) => {
      const files = {
        "main.bean": `include "${target}"\n`,
        ...Object.fromEntries(others.map((path) => [path, ""])),
      };
      const [error] = located([cycle(own)], files);
      expect([...place(error!), error!.hint]).toEqual([
        "main.bean",
        1,
        `"${target}" includes this file itself. ${wayOut}`,
      ]);
    });

    it("whose hint moves no file that names others from its folder", () => {
      const [error] = located([cycle(own)], {
        "main.bean": 'include "*.bean"\n',
        "a.bean": 'include "2026/a.bean"\n',
        "b.bean": "",
      });
      expect(error!.hint).toBe(
        `"*.bean" includes this file itself. ${LINE} an include for each of the other files.`,
      );
    });

    it("is in a file of a folder, named from the ledger's root", () => {
      const [error] = located(
        [
          cycle(
            "main.bean -> books/i.bean -> \0include-glob-0 -> books/i.bean",
          ),
        ],
        {
          "main.bean": 'include "books/i.bean"\n',
          "books/i.bean": '\ninclude "*.bean"\n',
          "books/a.bean": "",
          "books/b.bean": "",
        },
      );
      expect([...place(error!), error!.hint]).toEqual([
        "books/i.bean",
        2,
        `"*.bean" includes this file itself. ${LINE} an include for each of the other files, or move them to "books/entries" and write include "entries/*.bean".`,
      ]);
    });

    it("closes a longer cycle, with an error for each file it leads back to", () => {
      const out = located(
        [
          cycle(
            "main.bean -> books/i.bean -> \0include-glob-0 -> books/i.bean",
          ),
          cycle("main.bean -> books/i.bean -> \0include-glob-0 -> main.bean"),
        ],
        {
          "main.bean": 'include "books/i.bean"\n',
          "books/i.bean": '\ninclude "../**/*.bean"\n',
          "a.bean": "",
        },
      );
      expect(out.map((error) => [...place(error), error.hint])).toEqual([
        [
          "books/i.bean",
          2,
          '"../**/*.bean" includes this file itself. Write include "../a.bean" in its place.',
        ],
        [
          "books/i.bean",
          2,
          '"../**/*.bean" leads back to "main.bean", which includes this file. Write include "../a.bean" in its place.',
        ],
      ]);
    });

    // w31-routine/460 gives the k-th error of a chain to its k-th include.
    it("keeps its place among the cycles the engine placed, in either order", () => {
      const plain = "main.bean -> main.bean";
      const files = (lines: string) => ({ "main.bean": lines });
      expect(
        located(
          [cycle(plain, ["main.bean", 1]), cycle(own)],
          files('include "main.bean"\ninclude "*.bean"\n'),
        ).map(place),
      ).toEqual([
        ["main.bean", 1],
        ["main.bean", 2],
      ]);
      expect(
        located(
          [cycle(own), cycle(plain, ["main.bean", 2])],
          files('include "*.bean"\ninclude "main.bean"\n'),
        ).map(place),
      ).toEqual([
        ["main.bean", 1],
        ["main.bean", 2],
      ]);
    });

    it("has an error for each of two globs in one file", () => {
      const out = located(
        [cycle(own), cycle(own.replace("glob-0", "glob-1"))],
        {
          "main.bean": 'include "m*.bean"\ninclude "*.bean"\n',
          "a.bean": "",
        },
      );
      expect(out.map((error) => [...place(error), error.hint])).toEqual([
        [
          "main.bean",
          1,
          '"m*.bean" includes this file itself. Remove the include line.',
        ],
        [
          "main.bean",
          2,
          '"*.bean" includes this file itself. Write include "a.bean" in its place.',
        ],
      ]);
    });

    it.each<[string, string[], string[], number[]]>([
      ["a file, then a glob", ["a.bean", "*.bean"], ["a.bean"], [2]],
      ["a glob, then a file", ["*.bean", "a.bean"], ["a.bean"], [2]],
      [
        "a file and two globs",
        ["a.bean", "a*.bean", "*.bean"],
        ["a.bean", "a.bean"],
        [2, 3],
      ],
      [
        "a file three times",
        ["a.bean", "a.bean", "a.bean"],
        ["a.bean", "a.bean"],
        [2, 3],
      ],
      [
        "two files, then a glob",
        ["a.bean", "b.bean", "*.bean"],
        ["a.bean", "b.bean"],
        [3, 3],
      ],
    ])("counts each include: %s", (_, targets, repeated, lines) => {
      const out = located(
        repeated.map((path) =>
          engine(`Duplicate filename parsed: "books/${path}"`),
        ),
        {
          "main.bean": targets
            .map((target) => `include "books/${target}"\n`)
            .join(""),
          "books/a.bean": "",
          "books/b.bean": "",
        },
      );
      expect(out.map(place)).toEqual(lines.map((line) => ["main.bean", line]));
    });

    it("gives no second error to an include that closes a cycle on the file", () => {
      const chain = "main.bean -> b.bean -> a.bean";
      const out = located(
        [
          cycle(`${chain} -> \0include-glob-0 -> a.bean`),
          engine('Duplicate filename parsed: "a.bean"'),
        ],
        {
          "main.bean": 'include "b.bean"\ninclude "z.bean"\n',
          "b.bean": 'include "a.bean"\n',
          "a.bean": '\ninclude "a*.bean"\n',
          "z.bean": '\n\ninclude "a.bean"\n',
        },
      );
      expect(out.map(place)).toEqual([
        ["a.bean", 2],
        ["z.bean", 3],
      ]);
    });

    it("whose hint leaves out the files that an include before it loads", () => {
      const out = located(
        [engine('Duplicate filename parsed: "a.bean"'), cycle(own)],
        {
          "main.bean": 'include "a.bean"\ninclude "*.bean"\n',
          "a.bean": "",
          "b.bean": "",
          "c.bean": "",
        },
      );
      expect(out.map((error) => [...place(error), error.hint])).toEqual([
        ["main.bean", 2, null],
        [
          "main.bean",
          2,
          `"*.bean" includes this file itself. ${LINE} an include for each file it matches that no error on this line names.`,
        ],
      ]);
    });

    // "Remove the include line." on both would take books/a.bean out.
    it("whose hints can all be followed at once", () => {
      const out = located(
        [
          engine('Duplicate filename parsed: "books/a.bean"'),
          cycle(
            "main.bean -> \0include-glob-1 -> books/i.bean -> \0include-glob-0 -> books/i.bean",
          ),
          cycle(own.replace("glob-0", "glob-1")),
        ],
        {
          "main.bean": 'include "**/*.bean"\n',
          "books/i.bean": '\ninclude "*.bean"\n',
          "books/a.bean": "",
        },
      );
      expect(out.map((error) => [...place(error), error.hint])).toEqual([
        ["books/i.bean", 2, null],
        [
          "books/i.bean",
          2,
          '"*.bean" includes this file itself. Remove the include line.',
        ],
        [
          "main.bean",
          1,
          '"**/*.bean" includes this file itself. Write include "*/**/*.bean" in its place.',
        ],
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
      { "main.bean": "", "x.bean": "" },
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
