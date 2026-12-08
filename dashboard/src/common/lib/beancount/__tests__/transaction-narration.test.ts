import { describe, expect, it } from "vitest";
import { splitTransactionNarration } from "../transaction-narration";

describe("splitTransactionNarration", () => {
  it("keeps Unicode, inner whitespace, and the order of mixed trailing markers", () => {
    expect(
      splitTransactionNarration("Café  東京  #trip/1 ^a-1\t#work.2 ^inv_2 "),
    ).toEqual({
      narration: "Café  東京",
      tags: ["trip/1", "work.2"],
      links: ["a-1", "inv_2"],
    });
  });

  it("can save a tag without a narration", () => {
    expect(splitTransactionNarration("#trip")).toEqual({
      narration: "",
      tags: ["trip"],
      links: undefined,
    });
  });

  it("stops as soon as it reaches ordinary narration", () => {
    expect(splitTransactionNarration("Check #1042 for rent ^payment")).toEqual({
      narration: "Check #1042 for rent",
      tags: undefined,
      links: ["payment"],
    });
  });

  it.each([
    "Check #1042 for rent",
    "Café #trip ^",
    "Café #trip ^inv!",
    "Café#trip",
    undefined,
  ])("leaves %j intact when it has no trailing marker", (narration) => {
    expect(splitTransactionNarration(narration)).toEqual({
      narration,
      tags: undefined,
      links: undefined,
    });
  });
});
