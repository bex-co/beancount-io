import type { BeancountError, FileMap } from "@rustledger/wasm";
import {
  collectSourceFiles,
  extractIncludeTargets,
  resolveIncludeTarget,
} from "../file-map-loader";
import { withGlobIncludesRead } from "../glob-includes";
import { parseableFiles } from "../parseable-files";

/**
 * w31-routine/247. Beancount expands an include with Python's
 * `glob.glob(pattern, recursive=True)`: `*`, `?` and `[…]` match inside one
 * path part, and only a `**` that is a whole part spans folders. rustledger
 * 0.24's `*` and `?` also match `/`, and it refuses a `**` inside a part, so
 * the engine is handed each glob include as the files Python's glob gives.
 * The expected files below are stock beancount 3.2.3's on the same tree.
 */
const tx = (narration: string) =>
  `2026-01-05 * "${narration}"\n  Expenses:Food 1 USD\n  Assets:Cash\n`;
const MAIN = "2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Food\n";

function ledger(includes: string[], paths: string[]): FileMap {
  const files: FileMap = {
    "main.bean": `${MAIN}${includes.map((target) => `include "${target}"\n`).join("")}`,
  };
  for (const path of paths) files[path] = tx(path);
  return files;
}

/** A target with each one-character class read as its character. */
const unclassed = (target: string) => target.replace(/\[(.)\]/gu, "$1");

/**
 * What the engine loads from `parseableFiles(files)`, read the way it reads a
 * literal include: from the including file's folder, or from the root after a
 * `/`. A file read twice is listed twice, as the engine reports it. A glob
 * still left for the engine's own matcher fails the test, and a target behind
 * a NUL is one it reports as matching nothing, as written.
 */
function handed(files: FileMap) {
  const parseable = parseableFiles(files, "main.bean");
  const loads: string[] = [];
  const unmatched: string[] = [];
  const read = new Set<string>();
  const visit = (file: string): void => {
    if (!file.startsWith("\0")) loads.push(file);
    if (read.has(file)) return;
    read.add(file);
    for (const target of extractIncludeTargets(parseable[file]!)) {
      expect(target.replace(/\[.\]/gu, "")).not.toMatch(/[*?[]/u);
      if (target.startsWith("\0")) {
        unmatched.push(unclassed(target.slice(1)));
        continue;
      }
      visit(resolveIncludeTarget(file, unclassed(target)));
    }
  };
  visit("main.bean");
  return { loads, unmatched, sources: collectSourceFiles(files, "main.bean") };
}

describe("a glob include is handed to the engine as Beancount loads it", () => {
  it("loads no file in a folder under the pattern's (txns/*.bean)", () => {
    const loaded = handed(
      ledger(["txns/*.bean"], ["txns/a.bean", "txns/2025/q1/b.bean"]),
    );
    expect(loaded.loads).toEqual(["main.bean", "txns/a.bean"]);
    expect(loaded.sources).toEqual(["main.bean", "txns/a.bean"]);
    expect(loaded.unmatched).toEqual([]);
  });

  it("matches nothing where only a folder's file would match across a /", () => {
    const paths = ["txns/a.bean", "txns/2025/q1/b.bean"];
    for (const pattern of ["t*.bean", "txns?a.bean", "txns/2**/*.txt"]) {
      const loaded = handed(ledger([pattern], paths));
      expect(loaded.loads).toEqual(["main.bean"]);
      expect(loaded.sources).toEqual(["main.bean"]);
      expect(loaded.unmatched).toEqual([pattern]);
    }
  });

  it("reads a folder's file once when its own include names it too", () => {
    const loaded = handed(
      ledger(
        ["txns/*.bean", "txns/archive/*.bean"],
        ["txns/2026.bean", "txns/archive/2025.bean"],
      ),
    );
    expect(loaded.loads).toEqual([
      "main.bean",
      "txns/2026.bean",
      "txns/archive/2025.bean",
    ]);
  });

  it("reads a `**` inside a path part as `*`", () => {
    const inPart = handed(
      ledger(["txns/**.bean"], ["txns/a.bean", "txns/sub/b.bean"]),
    );
    expect(inPart.loads).toEqual(["main.bean", "txns/a.bean"]);
    expect(inPart.sources).toEqual(["main.bean", "txns/a.bean"]);
    const prefixed = handed(
      ledger(
        ["txns/2**/*.bean"],
        ["txns/2026/a.bean", "txns/2025/c.bean", "txns/2026/q1/b.bean"],
      ),
    );
    expect(prefixed.loads).toEqual([
      "main.bean",
      "txns/2025/c.bean",
      "txns/2026/a.bean",
    ]);
    expect(prefixed.sources).toEqual([
      "main.bean",
      "txns/2025/c.bean",
      "txns/2026/a.bean",
    ]);
  });

  it("leaves the controls as they load (**/, a literal, *s/, a hidden file)", () => {
    const paths = ["txns/a.bean", "txns/sub/b.bean", "txns/.old/c.bean"];
    expect(handed(ledger(["txns/**/*.bean"], paths)).loads).toEqual([
      "main.bean",
      "txns/a.bean",
      "txns/sub/b.bean",
    ]);
    expect(handed(ledger(["*s/a.bean"], paths)).loads).toEqual([
      "main.bean",
      "txns/a.bean",
    ]);
    expect(handed(ledger(["txns/*.bean"], paths)).loads).toEqual([
      "main.bean",
      "txns/a.bean",
    ]);
    const literal = ledger(["txns/a.bean"], paths);
    expect(parseableFiles(literal, "main.bean")).toBe(literal);
  });

  it("reads a glob from the folder of the file that writes it", () => {
    const files = ledger(["books/index.bean"], ["books/2026/a.bean"]);
    files["books/index.bean"] = 'include "*/*.bean"\ninclude "../*.bean"\n';
    expect(handed(files).loads).toEqual([
      "main.bean",
      "books/index.bean",
      "books/2026/a.bean",
      "main.bean",
    ]);
  });

  it("moves no line, and lists a file with a glob character in its name as itself", () => {
    const files = ledger(
      [],
      [
        "txns/[x].bean",
        "txns/q?*.bean",
        "txns/qa.bean",
        'txns/say "hi".bean',
        "txns/b\\s.bean",
      ],
    );
    files["main.bean"] +=
      'include "txns/*.bean" ; all of them\ninclude "txns/nothing*.bean"\n';
    const parseable = parseableFiles(files, "main.bean");
    expect(parseable["main.bean"]!.split("\n")).toEqual([
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food",
      'include "/\0include-glob-0" ; all of them',
      'include "\0txns/nothing[*].bean"',
      "",
    ]);
    expect(parseable["\0include-glob-0"]).toBe(
      [
        'include "txns/[[]x].bean"',
        'include "txns/b\\\\s.bean"',
        'include "txns/q[?][*].bean"',
        'include "txns/qa.bean"',
        'include "txns/say \\"hi\\".bean"',
        "",
      ].join("\n"),
    );
  });

  it("leaves a URL include and a file no include reaches as written", () => {
    const files = ledger(
      ["https://example.com/prices?x=*", "txns/*.bean"],
      ["txns/a.bean"],
    );
    files["draft.bean"] = 'include "txns/*.bean"\n';
    const parseable = parseableFiles(files, "main.bean");
    expect(parseable["main.bean"]).toContain(
      'include "https://example.com/prices?x=*"\n',
    );
    expect(parseable["draft.bean"]).toBe('include "txns/*.bean"\n');
  });

  // w31-routine/553: glob includes without whitespace (`include"txns/*.bean"`)
  // must expand through the same list-file rewrite so `*` does not cross `/`
  // or load hidden files, and unmatched globs keep NUL-prefixed reporting.
  it('rewrites glob includes written without whitespace (`include"..."`)', () => {
    const files: FileMap = {
      "main.bean": `${MAIN}include"txns/*.bean"\ninclude"txns/nothing*.bean"\n`,
      "txns/a.bean": tx("txns/a.bean"),
      "txns/2025/q1/b.bean": tx("txns/2025/q1/b.bean"),
      "txns/.hidden.bean": tx("txns/.hidden.bean"),
    };
    const loaded = handed(files);
    expect(loaded.loads).toEqual(["main.bean", "txns/a.bean"]);
    expect(loaded.sources).toEqual(["main.bean", "txns/a.bean"]);
    expect(loaded.unmatched).toEqual(["txns/nothing*.bean"]);
  });
});

describe("a hidden file in an included folder (w21/657)", () => {
  const hidden = (includes: string[]) =>
    ledger(includes, ["y/a.bean", "y/.hidden.bean", ".archive/old.bean"]);

  it("is not reached, or loaded, through a glob", () => {
    const loaded = handed(hidden(["y/*.bean", "**/*.bean"]));
    expect(loaded.sources).toEqual(["main.bean", "y/a.bean"]);
    expect(loaded.loads).toEqual([
      "main.bean",
      "y/a.bean",
      "main.bean",
      "y/a.bean",
    ]);
  });

  it("is loaded when an include names it or a pattern starts with a dot", () => {
    expect(handed(hidden(["y/.hidden.bean"])).loads).toEqual([
      "main.bean",
      "y/.hidden.bean",
    ]);
    expect(handed(hidden(["y/.*.bean", ".archive/*.bean"])).loads).toEqual([
      "main.bean",
      "y/.hidden.bean",
      ".archive/old.bean",
    ]);
  });
});

describe("withGlobIncludesRead", () => {
  const error = (message: string): BeancountError =>
    ({
      code: "LOAD",
      message,
      severity: "error",
      file: null,
      line: null,
    }) as unknown as BeancountError;

  it("names an unmatched pattern as written and leaves out the list files", () => {
    expect(
      withGlobIncludesRead([
        error(
          'include pattern "\0../t[*][[]][?]/[*][*].bean" does not match any files',
        ),
        error(
          'Duplicate filename parsed: "main.bean" (include cycle: main.bean -> \0include-glob-0 -> main.bean)',
        ),
      ]).map((read) => read.message),
    ).toEqual([
      'include pattern "../t*[]?/**.bean" does not match any files',
      'Duplicate filename parsed: "main.bean" (include cycle: main.bean -> main.bean)',
    ]);
  });

  it("returns errors that name no list file as they are", () => {
    const errors = [error('Duplicate filename parsed: "txns/a.bean"')];
    expect(withGlobIncludesRead(errors)).toBe(errors);
  });
});
