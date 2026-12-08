import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { compileAppCss, parseRules } from "@/test/tailwind";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../dropdown-menu";
import {
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuSubButton,
  SidebarProvider,
} from "../sidebar";

vi.mock("@/common/hooks/use-mobile", () => ({ useIsMobile: () => false }));

async function rulesOf(elements: HTMLElement[]) {
  return parseRules(
    await compileAppCss(elements.flatMap((element) => [...element.classList])),
  );
}

function expectNoOutlineAtRest(
  elements: HTMLElement[],
  rules: Map<string, string>,
) {
  for (const element of elements) {
    expect(element).toHaveClass("outline-none");
    expect(element).not.toHaveClass("outline-hidden");
  }
  const rest = rules.get("outline-none");
  expect(rest).toMatch(/outline-style:\s*none/);
  expect(rest).not.toContain("forced-colors: active");
}

describe("navigation focus under forced colors", () => {
  it("adds a system outline only on keyboard focus in the sidebar", async () => {
    render(
      <SidebarProvider>
        <SidebarGroupLabel asChild>
          <a href="#group">Group label</a>
        </SidebarGroupLabel>
        <SidebarGroupAction>Group action</SidebarGroupAction>
        <SidebarMenuButton asChild>
          <a href="#item">Menu item</a>
        </SidebarMenuButton>
        <SidebarMenuAction>Menu action</SidebarMenuAction>
        <SidebarMenuSubButton href="#sub">Submenu item</SidebarMenuSubButton>
      </SidebarProvider>,
    );
    const elements = [
      ...screen.getAllByRole("link"),
      ...screen.getAllByRole("button"),
    ];
    const rules = await rulesOf(elements);
    expectNoOutlineAtRest(elements, rules);

    const outline = [
      ["[outline-style:solid]", "outline-style: solid"],
      ["outline-2", "outline-width: 2px"],
      ["outline-offset-2", "outline-offset: 2px"],
      ["outline-[CanvasText]", "outline-color: CanvasText"],
    ];
    for (const [utility, declaration] of outline) {
      const candidate = `forced-colors:focus-visible:${utility}`;
      for (const element of elements) expect(element).toHaveClass(candidate);
      expect(rules.get(candidate)).toContain("&:focus-visible");
      expect(rules.get(candidate)).toContain("forced-colors: active");
      expect(rules.get(candidate)).toContain(declaration);
    }
  });

  it("uses the system highlight only on the highlighted menu item", async () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Options</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Open</DropdownMenuItem>
          <DropdownMenuCheckboxItem checked>
            Show details
          </DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup value="csv">
            <DropdownMenuRadioItem value="csv">CSV</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const elements = [
      ...screen.getAllByRole("menuitem"),
      screen.getByRole("menuitemcheckbox"),
      screen.getByRole("menuitemradio"),
    ];
    expect(elements).toHaveLength(4);
    const rules = await rulesOf(elements);
    expectNoOutlineAtRest(elements, rules);

    const highlight = "data-[highlighted]:forced-selected";
    for (const element of elements) expect(element).toHaveClass(highlight);
    const rule = rules.get(highlight);
    expect(rule).toContain("&[data-highlighted]");
    expect(rule).toContain("forced-colors: active");
    expect(rule).toContain("background-color: Highlight !important");
    expect(rule).toContain("color: HighlightText !important");
    expect(rule).toContain("forced-color-adjust: none");
  });
});
