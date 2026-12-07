import { refuseDanglingDeletes } from "@/features/ledger/utils/include-references";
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
