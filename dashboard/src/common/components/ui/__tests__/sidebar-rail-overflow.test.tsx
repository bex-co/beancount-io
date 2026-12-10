import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { compileAppCss, parseRules } from "@/test/tailwind";
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenuButton,
  SidebarProvider,
} from "../sidebar";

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

  it("fits the padding, target and glyph inside the fixed fine-pointer rail (w5/1544)", async () => {
    const { container } = render(
      <SidebarProvider defaultOpen={false}>
        <SidebarHeader />
        <SidebarGroup />
        <SidebarFooter>
          <SidebarMenuButton>Ledger settings</SidebarMenuButton>
        </SidebarFooter>
      </SidebarProvider>,
    );
    const sections = Array.from(
      container.querySelectorAll(
        '[data-slot="sidebar-header"], [data-slot="sidebar-group"], [data-slot="sidebar-footer"]',
      ),
    );
    const button = screen.getByRole("button", { name: "Ledger settings" });
    const classes = [
      ...new Set([...sections, button].flatMap((node) => [...node.classList])),
    ];
    const rules = parseRules(await compileAppCss(classes));

    for (const section of sections) {
      expect(section).toHaveClass(
        "rail:px-[8px]",
        "pointer-coarse:rail:px-1.5",
        "p-2",
      );
    }
    expect(rules.get("rail:px-[8px]")).toMatch(/padding-inline:\s*8px/);
    expect(rules.get("rail:size-[32px]!")).toMatch(
      /width:\s*32px\s*!important/,
    );
    expect(rules.get("rail:p-[8px]!")).toMatch(/padding:\s*8px\s*!important/);
    expect(rules.get("rail:[&>svg]:size-[16px]")).toMatch(/width:\s*16px/);
    expect(button).toHaveClass(
      "pointer-coarse:rail:size-11!",
      "pointer-coarse:rail:p-3.5!",
    );
  });
});
