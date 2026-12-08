import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { compileAppCss, parseRules } from "@/test/tailwind";
import { SidebarContent } from "../sidebar";

describe("sidebar rail overflow", () => {
  it("keeps vertical scrolling and clips horizontal overflow in both rail states", async () => {
    const { container } = render(<SidebarContent />);
    const content = container.querySelector('[data-slot="sidebar-content"]')!;
    const classes = [...content.classList];
    const compiled = parseRules(await compileAppCss(classes));
    const railRules = classes
      .filter((className) => className.startsWith("rail:"))
      .map((className) => compiled.get(className))
      .join("\n");

    expect(compiled.get("overflow-auto")).toContain("overflow: auto");
    expect(railRules).not.toMatch(/\boverflow(?:-y)?:\s*hidden/);
    expect(railRules).toContain("overflow-x: hidden");
    expect(railRules).toContain('[data-collapsible="icon"]');
    expect(railRules).toContain('[data-rail="auto"]');
    expect(railRules).toMatch(/scrollbar-width:\s*none\s*!important/);
    expect(railRules).toContain("::-webkit-scrollbar");
    expect(railRules).toMatch(/display:\s*none\s*!important/);
  });
});
