import { describe, expect, it } from "vitest";
import { normalizeListSearchText } from "../list-search-params";

describe("normalizeListSearchText", () => {
  it("bounds text in characters, never splitting an astral one", () => {
    // 99 characters (100 UTF-16 units): kept whole within the 100 bound.
    const fits = `${"a".repeat(98)}😀`;
    expect(normalizeListSearchText(fits)).toBe(fits);
    // The emoji sits on the cut: kept whole, not halved into a lone surrogate.
    const cut = normalizeListSearchText(`${"a".repeat(99)}😀${"b".repeat(5)}`);
    expect(cut).toBe(`${"a".repeat(99)}😀`);
    expect(cut?.isWellFormed()).toBe(true);
  });
});
