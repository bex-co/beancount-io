import { describe, expect, it } from "vitest";
import { compileAppCss } from "./tailwind";

describe("focus outlines in forced colors", () => {
  it("restores keyboard focus outside the base and utility layers", async () => {
    const css = await compileAppCss([
      "outline-none",
      "outline-hidden",
      "focus-visible:ring-2",
    ]);
    const focus =
      /^@media \(forced-colors: active\) \{\n([\s\S]*?)^\}/m.exec(css)?.[1] ??
      "";
    expect(focus).toMatch(
      /:focus-visible:not\([\s\S]+outline: 2px solid CanvasText;/,
    );
    expect(focus).toContain('[data-slot="tabs-content"]');
    expect(focus).toContain(".hierarchy-scroll");
    expect(focus).toContain("outline-offset: -2px;");
  });
});
