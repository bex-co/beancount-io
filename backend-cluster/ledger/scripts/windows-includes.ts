/**
 * Includes written with Windows separators, on the live engine through the
 * real parse (w23-routine/533). The engine reads a `\` in an include as a `/`,
 * while the service took it for a character of the name: the file counted, but
 * `source-files` left it out, no check read it, and a missing one was reported
 * with no line. Stock Beancount takes a `\` for a separator only on Windows.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { collectSourceFiles } from "@/foundation/rustledger/file-map-loader";
import { loadRustledger } from "@/foundation/rustledger/loader";

const MAIN =
  '2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Food\ninclude "books/index.bean"\n';
const entry = (path: string) =>
  `2026-01-05 * "${path}"\n  Expenses:Food  1.00 USD\n  Assets:Cash\n`;

/** A ledger whose `books/index.bean` includes `written`, a transaction per path. */
function tree(written: string, paths: readonly string[]): FileMap {
  const files: FileMap = {
    "main.bean": MAIN,
    "books/index.bean": `include "${written}"\n`,
  };
  for (const path of paths) files[path] = entry(path);
  return files;
}

const narrations = (directives: readonly DirectiveJson[]) =>
  directives
    .flatMap((directive) =>
      directive.type === "transaction" ? [directive.narration ?? ""] : [],
    )
    .sort();

async function read(files: FileMap) {
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  return {
    errors: snapshot.errors.map(({ file, line, message, hint }) => ({
      place: `${file}:${line}`,
      message,
      hint,
    })),
    counted: narrations(snapshot.directives),
    listed: collectSourceFiles(files, "main.bean"),
  };
}

/** What the file `written` names, or nothing, for the engine and the service. */
const LOADS: ReadonlyArray<readonly [written: string, loaded: string[]]> = [
  ["y\\\\a.bean", ["books/y/a.bean"]],
  [".\\\\a.bean", ["books/a.bean"]],
  ["..\\\\a.bean", ["a.bean"]],
  ["\\\\a.bean", ["books/a.bean"]],
  ["/books\\\\a.bean", ["books/a.bean"]],
  ["y\\\\q/a.bean", ["books/y/q/a.bean"]],
  ["y\\\\q/../a.bean", ["books/y/a.bean"]],
  ["y\\\\a.bean\\\\", ["books/y/a.bean"]],
  ["y/a.bean/", ["books/y/a.bean"]],
  ["y\\\\*.bean", ["books/y/a.bean"]],
  ["..\\\\books\\\\y\\\\**\\\\a.bean", ["books/y/a.bean", "books/y/q/a.bean"]],
  ["C:\\\\books\\\\a.bean", []],
  ["..\\\\..\\\\a.bean", []],
  ["/..\\\\a.bean", []],
  ["/../a.bean", []],
  ["\\\\", []],
  ["y\\a.bean", []],
  ["y\\*.bean", []],
];
const PATHS = [
  "a.bean",
  "books/a.bean",
  "books/y/a.bean",
  "books/y/q/a.bean",
];

/**
 * Patterns in a file only the engine knew it loads, each a target of
 * `books/index.bean`: the engine's own matcher loads what it always did.
 */
const ENGINE_GLOBBED = [
  "y/*.bean",
  "y\\\\*.bean",
  "y/**/*.bean",
  "y/**",
  "**/a.bean",
  "y/?.bean",
  "y?a.bean",
  "y[!x]a.bean",
  "y/[ab].bean",
  "y/*/a.bean",
];

/** Each include a hint can mend, with the files the ledger has. */
const MENDED: ReadonlyArray<readonly [written: string, paths: string[]]> = [
  ["y\\\\2026.bean", []],
  ["..\\\\2026.bean", []],
  ["y\\\\2*.bean", []],
  ["y\\\\q", ["books/y/q/a.bean"]],
  ["y\\2026.bean", ["books/y/2026.bean"]],
  ["y\\2026.bean", []],
  ["y\\new\\\\bank.bean", ["books/y/new/bank.bean"]],
  ["txns\\bank\\food.bean", []],
  ["y\\*.bean", ["books/y/a.bean"]],
  ["y\\2*.bean", []],
  ["y\\q", ["books/y/q/a.bean"]],
];

/** `files` with what `hint` asks for: its line written, its file created. */
function followed(files: FileMap, hint: string): FileMap {
  const line = /Write include ("[^"]+") in its place/u.exec(hint)?.[1];
  const path = /(?:reate|matching) "([^"]+)"/u.exec(hint)?.[1];
  return {
    ...files,
    ...(line && { "books/index.bean": `include ${line}\n` }),
    ...(path && { [path.replaceAll("*", "026")]: entry("new") }),
  };
}

export async function verifyWindowsIncludes(): Promise<void> {
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": 'include "y\\\\a.bean"\n', "y/a.bean": entry("a") },
    "main.bean",
  );
  const rawCount = raw.directiveCount();
  raw.free();
  deepStrictEqual(
    rawCount,
    1,
    'the raw engine no longer reads include "y\\\\a.bean" as y/a.bean; make resolveIncludeTarget, and its twin in backend-v2, follow it',
  );

  for (const [written, loaded] of LOADS) {
    const found = await read(tree(written, PATHS));
    deepStrictEqual(
      [found.counted, found.listed, found.errors.map(({ place }) => place)],
      [
        loaded,
        ["books/index.bean", "main.bean", ...loaded].sort(),
        loaded.length === 0 ? ["books/index.bean:1"] : [],
      ],
      `include "${written}" counts the files the service lists (got ${JSON.stringify(found)})`,
    );
  }

  for (const pattern of ENGINE_GLOBBED) {
    const files = {
      ...tree(pattern, [...PATHS, "books/y/.h.bean", "books/y/.q/b.bean"]),
      "main.bean": MAIN.replace("books/", "books\\\\"),
    };
    const engine = mod.Ledger.fromFiles(files, "main.bean");
    const own = narrations(engine.getDirectives());
    engine.free();
    const { counted, listed } = await read(files);
    deepStrictEqual(
      [counted, listed],
      [own, ["books/index.bean", "main.bean", ...own].sort()],
      `include "${pattern}" in a file reached by a \\ loads what the engine matches, and the service lists it`,
    );
  }

  for (const [written, paths] of MENDED) {
    const files = tree(written, paths);
    const hint = (await read(files)).errors[0]?.hint ?? "";
    const mended = await read(followed(files, hint));
    deepStrictEqual(
      [mended.errors, mended.counted.length],
      [[], 1],
      `the hint for include "${written}" clears it (got ${JSON.stringify([hint, mended])})`,
    );
  }

  // A check that reads the source said nothing of a file reached by a `\`.
  const odd =
    '2026-01-03 * "Dell 27" Monitor"\n  Expenses:Food  1.00 USD\n  Assets:Cash\noption "nope" "x"\n2026-01-04 custom "x" true\n';
  const [slash, backslash] = await Promise.all(
    ["y/a.bean", "y\\\\a.bean"].map((written) =>
      read({ ...tree(written, []), "books/y/a.bean": odd }),
    ),
  );
  deepStrictEqual(
    backslash,
    slash,
    "the errors of an included file do not depend on the include's separator",
  );
  deepStrictEqual(slash!.errors.length > 0, true, "the odd file has errors");

  console.log(
    "✓ an include with Windows separators loads the files the service lists, and each hint clears its error (w23-routine/533)",
  );
}
