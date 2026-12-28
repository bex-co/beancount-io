import { describe, expect, it } from "vitest";
import { escapeTooltipText } from "../tooltip";

describe("escapeTooltipText", () => {
  it("writes each character HTML reads as markup as an entity", () => {
    expect(escapeTooltipText(`<a href="x" title='y'>&</a>`)).toBe(
      "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;",
    );
  });
});
