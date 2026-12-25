import {
  findDanglingDeleteIncluders,
  planIncludeRemovals,
  refuseDanglingDeletes,
} from "@/features/ledger/utils/include-references";
import { BadUserInputError } from "@/shared/errors";

function refusal(
  ...args: Parameters<typeof refuseDanglingDeletes>
): BadUserInputError {
  try {
    refuseDanglingDeletes(...args);
  } catch (error) {
    expect(error).toBeInstanceOf(BadUserInputError);
    return error as BadUserInputError;
  }
  throw new Error("refuseDanglingDeletes did not refuse");
}

describe("refuseDanglingDeletes", () => {
  const dangling = new Map([
    ["third.bean", ["main.bean"]],
    ["second.bean", ["main.bean", "books/all.bean"]],
  ]);

  it("is silent when nothing dangles", () => {
    expect(() => refuseDanglingDeletes(new Map())).not.toThrow();
    expect(() =>
      refuseDanglingDeletes(new Map(), "removeIncludes"),
    ).not.toThrow();
  });

  // w31-routine/398: the remedy names the one-call fix, as the rename refusal names
  // `updateIncludes`, in the spelling of the surface that refused.
  it.each(["removeIncludes", "remove_includes"] as const)(
    "names %s as the fix in the message, the field and the hint",
    (flag) => {
      const error = refusal(dangling, flag);
      expect(error.message).toContain(`pass ${flag}: true`);
      expect(error.metadata).toMatchObject({
        field: flag,
        hint: expect.stringContaining(`\`${flag}: true\``),
      });
    },
  );

  it("points a caller with no flag at the same batch", () => {
    const error = refusal(dangling);
    expect(error.message).toContain("in the same batch");
    expect(error.message).not.toMatch(/removeIncludes|remove_includes/);
    expect(error.metadata?.field).toBeUndefined();
    expect(error.metadata?.hint).toContain("in the same batch");
  });

  // The dashboard and mobile read the includers from the segment that ends
  // at `; ` to offer "Remove include and delete?" (w21/587).
  it.each([undefined, "removeIncludes", "remove_includes"] as const)(
    "keeps one `<path> is still included by …` segment per file, sorted (flag %s)",
    (flag) => {
      const segments = refusal(dangling, flag).message.split("; ");
      expect(segments.slice(0, 2)).toEqual([
        "second.bean is still included by main.bean, books/all.bean",
        "third.bean is still included by main.bean",
      ]);
      expect(segments.slice(2).join("; ")).not.toContain(
        "is still included by",
      );
    },
  );
});

// w31-routine/573: delete guard and removeIncludes honor syntax-recovered includes.
describe("findDanglingDeleteIncluders and planIncludeRemovals for syntax-recovered includes (w31-routine/573)", () => {
  function access(files: Record<string, string>) {
    return {
      listDir: async (dir?: string) => {
        if (dir !== undefined) return [];
        return Object.keys(files).map((path) => ({ path, type: "file" }));
      },
      readFiles: async (paths: string[]) =>
        paths
          .filter((path) => Object.hasOwn(files, path))
          .map((path) => ({
            path,
            content: files[path],
            sha: `sha-${path}`,
          })),
      listSourceFiles: async () => Object.keys(files),
    };
  }

  it.each([
    ["comment-like prefix", '// include "sub.bean"\n'],
    ["tag prefix", '#TODO include "sub.bean"\n'],
    ["preceding option", 'option "title" "t" include "sub.bean"\n'],
    ["tight spacing", 'option"title""t"include"sub.bean"\n'],
    [
      "indented posting line",
      '2026-02-01 * "a"\n  Assets:Cash -5.00 USD include "sub.bean"\n',
    ],
  ])("flags a file included via %s", async (_label, main) => {
    const dangling = await findDanglingDeleteIncluders({
      ...access({ "main.bean": main, "sub.bean": "; sub\n" }),
      deletedPaths: ["sub.bean"],
    });
    expect(dangling).toEqual(new Map([["sub.bean", ["main.bean"]]]));
  });

  it("ignores recovered glob includes, skipped lines, comments, and trailing-junk lines", async () => {
    const main = [
      '// include "*.bean"',
      '* include "sub.bean"',
      '# include "sub.bean"',
      '; include "sub.bean"',
      '// include "sub.bean" junk',
      "",
      '  include "sub.bean" extra',
      '  include "sub.bean" "other.bean"',
      '  include "sub.bean" #archived',
      '2026-02-01 * "memo',
      '// include "sub.bean"',
      'end"',
      "",
    ].join("\n");
    const dangling = await findDanglingDeleteIncluders({
      ...access({ "main.bean": main, "sub.bean": "; sub\n" }),
      deletedPaths: ["sub.bean"],
    });
    expect(dangling.size).toBe(0);
  });

  // w23-routine/483: the guard and the removal read one rule for an escaped name.
  it("flags and strips an include of an escaped name, and neither for a pattern", async () => {
    const main = [
      'include "a[[]1].bean"',
      'include "a[1].bean"',
      'include "a*.bean"',
      'include "**/*.bean"',
      "",
    ].join("\n");
    const files = { "main.bean": main, "a[1].bean": "; a\n", "a1.bean": "" };
    const both = ["a[1].bean", "a1.bean"];
    expect(
      await findDanglingDeleteIncluders({
        ...access(files),
        deletedPaths: both,
      }),
    ).toEqual(new Map([["a[1].bean", ["main.bean"]]]));
    expect(
      await planIncludeRemovals({ ...access(files), deletedPaths: both }),
    ).toEqual([
      {
        path: "main.bean",
        sha: "sha-main.bean",
        droppedLines: [1],
        content: main.slice(main.indexOf("\n") + 1),
      },
    ]);
    // A batch that drops the line itself leaves nothing dangling.
    const dropped = await findDanglingDeleteIncluders({
      ...access(files),
      deletedPaths: both,
      overlays: new Map([["main.bean", 'include "a[1].bean"\n']]),
    });
    expect(dropped.size).toBe(0);
  });

  // w23-routine/533: the ledger loads the file, so deleting it needs the guard.
  it("flags and strips an include written with Windows separators", async () => {
    const files = {
      "main.bean":
        'include "txns\\\\2026.bean"\ninclude "txns\\\\*.bean"\ninclude "txns\\2026.bean"\n',
      "books/index.bean": 'include "..\\\\txns\\\\2026.bean"\n',
      "txns/2026.bean": "; txns\n",
    };
    const deletedPaths = ["txns/2026.bean"];
    expect(
      await findDanglingDeleteIncluders({ ...access(files), deletedPaths }),
    ).toEqual(new Map([["txns/2026.bean", ["main.bean", "books/index.bean"]]]));
    const removals = await planIncludeRemovals({
      ...access(files),
      deletedPaths,
    });
    // A single `\` is an escape, so that line names `txns2026.bean`.
    expect(removals.map(({ path, content }) => [path, content])).toEqual([
      ["books/index.bean", ""],
      ["main.bean", 'include "txns\\\\*.bean"\ninclude "txns\\2026.bean"\n'],
    ]);
  });

  it("flags and strips clean standalone indented includes while leaving refused trailing-text ones untouched (w31-routine/604)", async () => {
    const main = [
      "2026-01-01 open Assets:Cash USD",
      "",
      '  include "sub.bean" extra',
      '  include "sub.bean"',
      '  include "sub.bean" ; note',
      "",
    ].join("\n");
    const dangling = await findDanglingDeleteIncluders({
      ...access({ "main.bean": main, "sub.bean": "; sub\n" }),
      deletedPaths: ["sub.bean"],
    });
    expect(dangling).toEqual(new Map([["sub.bean", ["main.bean"]]]));

    const removals = await planIncludeRemovals({
      ...access({ "main.bean": main, "sub.bean": "; sub\n" }),
      deletedPaths: ["sub.bean"],
    });
    expect(removals).toEqual([
      {
        path: "main.bean",
        sha: "sha-main.bean",
        droppedLines: [4, 5],
        content: [
          "2026-01-01 open Assets:Cash USD",
          "",
          '  include "sub.bean" extra',
          "",
        ].join("\n"),
      },
    ]);
  });

  it("drops junk-prefixed recovered include lines whole and strips only the include slice after valid directives or postings", async () => {
    const main = [
      '\uFEFF// include "sub.bean"',
      'option "title" "t" include "sub.bean" ; keep',
      '2026-02-01 * "a" include "sub.bean"',
      '  Assets:Cash -5.00 USD include "sub.bean"',
      "  Expenses:Food 5.00 USD",
      'include "kept.bean" include "sub.bean"',
      'include "sub.bean" include "sub.bean"',
      "",
    ].join("\n");
    const removals = await planIncludeRemovals({
      ...access({
        "main.bean": main,
        "sub.bean": "; sub\n",
        "kept.bean": "; kept\n",
      }),
      deletedPaths: ["sub.bean"],
    });
    expect(removals).toEqual([
      {
        path: "main.bean",
        sha: "sha-main.bean",
        droppedLines: [1, 7],
        content: [
          '\uFEFFoption "title" "t" ; keep',
          '2026-02-01 * "a"',
          "  Assets:Cash -5.00 USD",
          "  Expenses:Food 5.00 USD",
          'include "kept.bean"',
          "",
        ].join("\n"),
      },
    ]);
  });

  it("drops a chained include line whole when every target on it is deleted", async () => {
    const removals = await planIncludeRemovals({
      ...access({
        "main.bean":
          'include "a.bean" include "b.bean"\n2026-01-01 open Assets:Cash\n',
        "a.bean": "; a\n",
        "b.bean": "; b\n",
      }),
      deletedPaths: ["a.bean", "b.bean"],
    });
    expect(removals).toEqual([
      {
        path: "main.bean",
        sha: "sha-main.bean",
        droppedLines: [1],
        content: "2026-01-01 open Assets:Cash\n",
      },
    ]);
  });
});
