import fs from "fs";
import path from "path";
import { buildSchema, parse, validate } from "graphql";
import {
  decodeLedgerFileContent,
  encodeLedgerFileContent,
} from "../../../common/ledger-file-content";
import {
  canIncludeNewFile,
  includeInEntryPoint,
  withIncludeLine,
} from "../include-new-file";

// w21/588: a file nothing includes is read by no one, so entries typed into it
// never count.
// w23-routine/275: uppercase and mixed-case .BEAN / .Beancount names must be
// offered the same include as lowercase ones, while rejecting MAIN.BEAN.
describe("canIncludeNewFile", () => {
  it("offers the include for a Beancount file in any extension casing", () => {
    expect(canIncludeNewFile("investments.bean")).toBe(true);
    expect(canIncludeNewFile("books/2026/jan.beancount")).toBe(true);
    expect(canIncludeNewFile("qa-20261207-upper.BEAN")).toBe(true);
    expect(canIncludeNewFile("notes.Beancount")).toBe(true);
    expect(canIncludeNewFile("budget.BeAn")).toBe(true);
    expect(canIncludeNewFile("books/2026.BEAN")).toBe(true);
    expect(canIncludeNewFile("books/MAIN.BEAN")).toBe(true);
  });

  it("leaves it out for the entry point, other files and awkward names", () => {
    expect(canIncludeNewFile("main.bean")).toBe(false);
    expect(canIncludeNewFile("MAIN.BEAN")).toBe(false);
    expect(canIncludeNewFile("Main.Bean")).toBe(false);
    expect(canIncludeNewFile("notes.txt")).toBe(false);
    expect(canIncludeNewFile("notes.TXT")).toBe(false);
    expect(canIncludeNewFile('a"b.bean')).toBe(false);
    expect(canIncludeNewFile('a"b.BEAN')).toBe(false);
    expect(canIncludeNewFile("a\\b.bean")).toBe(false);
    expect(canIncludeNewFile("a\\b.BEAN")).toBe(false);
  });
});

describe("withIncludeLine", () => {
  it("adds the line after the last include, as one added line", () => {
    const before =
      'option "title" "x"\ninclude "a.bean"\ninclude "b.bean"\n\n2026-01-01 open Assets:Cash\n';
    expect(withIncludeLine(before, "c.bean")).toBe(
      'option "title" "x"\ninclude "a.bean"\ninclude "b.bean"\ninclude "c.bean"\n\n2026-01-01 open Assets:Cash\n',
    );
  });

  it("appends to a file with no includes, ending the last line first", () => {
    expect(withIncludeLine("2026-01-01 open Assets:Cash", "c.bean")).toBe(
      '2026-01-01 open Assets:Cash\ninclude "c.bean"\n',
    );
    expect(withIncludeLine("", "c.bean")).toBe('include "c.bean"\n');
  });

  it("handles an include on the last line with no newline", () => {
    expect(withIncludeLine('include "a.bean"', "c.bean")).toBe(
      'include "a.bean"\ninclude "c.bean"\n',
    );
  });

  it("keeps a CRLF file's line ending", () => {
    expect(withIncludeLine('include "a.bean"\r\nx\r\n', "c.bean")).toBe(
      'include "a.bean"\r\ninclude "c.bean"\r\nx\r\n',
    );
  });

  it("changes nothing when the exact path is already included", () => {
    expect(withIncludeLine('include "c.bean"\n', "c.bean")).toBe(null);
    expect(withIncludeLine('  include "c.bean" ; note\n', "c.bean")).toBe(null);
  });

  it("does not take a similar path for the same one", () => {
    expect(withIncludeLine('include "dir/c.bean"\n', "c.bean")).toBe(
      'include "dir/c.bean"\ninclude "c.bean"\n',
    );
  });

  it("preserves the file's on-disk casing in the include directive", () => {
    expect(
      withIncludeLine('include "a.bean"\n', "qa-20261207-upper.BEAN"),
    ).toBe('include "a.bean"\ninclude "qa-20261207-upper.BEAN"\n');
  });

  it("writes a [ as a class, or Beancount reads the name as a pattern", () => {
    expect(withIncludeLine("", "notes [2026].bean")).toBe(
      'include "notes [[]2026].bean"\n',
    );
    expect(withIncludeLine('include "a [[]1]/b.bean"\n', "a [1]/b.bean")).toBe(
      null,
    );
    // The same text unescaped is a pattern that does not match the file.
    expect(withIncludeLine('include "[1].bean"\n', "[1].bean")).toBe(
      'include "[1].bean"\ninclude "[[]1].bean"\n',
    );
  });
});

/** A server holding `main.bean`, and the include lines written to it. */
function serverWith({
  main,
  loaded,
  size,
}: {
  main: string | null;
  /** The files the ledger loads, or the error the read ends in. */
  loaded: string[] | Error;
  size?: number;
}) {
  const written: { content: string; sha: string; message: string }[] = [];
  const policies: Record<string, string> = {};
  const nameOf = (query: any): string => query.definitions[0].name.value;
  const client = {
    query: async ({ query, fetchPolicy }: any) => {
      const name = nameOf(query);
      policies[name] = fetchPolicy;
      if (name === "LedgerSourceFiles") {
        if (loaded instanceof Error) throw loaded;
        return { data: { getLedgerSourceFiles: loaded } };
      }
      return {
        data: {
          getLedgerFile: {
            content: main === null ? null : encodeLedgerFileContent(main),
            encoding: main === null ? null : "base64",
            sha: "main-sha",
            size: size ?? main?.length ?? 0,
          },
        },
      };
    },
    mutate: async ({ variables }: any) => {
      written.push({
        content: decodeLedgerFileContent(variables.content, "base64"),
        sha: variables.sha,
        message: variables.message,
      });
      return { data: { updateLedgerFile: { sha: "next" } } };
    },
  };
  const include = (file: string) =>
    includeInEntryPoint(client as never, "alice/books", file);
  return { include, written, policies };
}

// w23-routine/481: with `include "2026/*.bean"` in main.bean, the line added
// for a new 2026/dec.bean gave a clean ledger "Duplicate filename parsed".
describe("includeInEntryPoint", () => {
  it("writes nothing, and reports no failure, when a pattern loads the file", async () => {
    const { include, written, policies } = serverWith({
      main: 'include "2026/*.bean"\n',
      loaded: ["main.bean", "2026/dec.bean"],
    });
    expect(await include("2026/dec.bean")).toBe(true);
    expect(written).toEqual([]);
    // A list from before the file was created would not have it.
    expect(policies.LedgerSourceFiles).toBe("no-cache");
  });

  it("adds one include for a file nothing loads", async () => {
    const { include, written } = serverWith({
      main: 'include "a.bean"\n',
      loaded: ["main.bean", "a.bean"],
    });
    expect(await include("c.bean")).toBe(true);
    expect(written).toEqual([
      {
        content: 'include "a.bean"\ninclude "c.bean"\n',
        sha: "main-sha",
        message: "include c.bean",
      },
    ]);
  });

  it("goes by the entry point's text when the loaded files can't be read", async () => {
    const loaded = new Error("Network request failed");
    const plain = serverWith({ main: "", loaded });
    expect(await plain.include("c.bean")).toBe(true);
    expect(plain.written.map(({ content }) => content)).toEqual([
      'include "c.bean"\n',
    ]);
    const already = serverWith({ main: 'include "c.bean"\n', loaded });
    expect(await already.include("c.bean")).toBe(true);
    expect(already.written).toEqual([]);
  });

  it("does not write over an entry point sent without its text", async () => {
    const { include, written } = serverWith({
      main: null,
      loaded: ["main.bean"],
      size: 11_000_000,
    });
    expect(await include("c.bean")).toBe(false);
    expect(written).toEqual([]);
  });

  it("reads the loaded files in a document older and current servers accept", () => {
    const common = path.join(__dirname, "..", "..", "..", "common");
    const document = parse(
      fs.readFileSync(
        path.join(common, "graphql", "queries", "ledgerSourceFiles.graphql"),
        "utf8",
      ),
    );
    for (const schema of [
      path.join(common, "__tests__", "fixtures", "older-server.schema.graphql"),
      path.join(common, "..", "generated-graphql", "schema.graphql"),
    ]) {
      expect(
        validate(buildSchema(fs.readFileSync(schema, "utf8")), document),
      ).toEqual([]);
    }
  });
});
