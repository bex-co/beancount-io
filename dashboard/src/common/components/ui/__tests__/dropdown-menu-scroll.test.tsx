import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { compileAppCss, parseRules } from "@/test/tailwind";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../dropdown-menu";

describe("dropdown submenu overflow", () => {
  it("uses Radix's available height and scrolls vertically", async () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>User menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Language</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value="en">
                <DropdownMenuRadioItem value="en">
                  English
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="ko">한국어</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Language" }), {
      key: "ArrowRight",
    });
    const submenu = screen
      .getByRole("menuitemradio", { name: "한국어" })
      .closest('[data-slot="dropdown-menu-sub-content"]')!;
    const rules = parseRules(await compileAppCss([...submenu.classList]));

    expect(
      rules.get("max-h-(--radix-dropdown-menu-content-available-height)"),
    ).toContain(
      "max-height: var(--radix-dropdown-menu-content-available-height)",
    );
    expect(rules.get("overflow-y-auto")).toContain("overflow-y: auto");
    expect(rules.get("overflow-x-hidden")).toContain("overflow-x: hidden");
    expect(submenu).not.toHaveClass("overflow-hidden");
  });
});
