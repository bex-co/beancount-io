import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LedgerSidebarContent } from "../ledger-sidebar-content";

afterEach(() => vi.unstubAllGlobals());

function renderContent() {
  let notifyResize = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        notifyResize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const { container } = render(
    <LedgerSidebarContent
      inRail
      currentPath="/ledger/alice/books/files/tree/main"
    >
      <div>
        <button>Overview</button>
        <a href="/files" data-sidebar="menu-button" data-active="true">
          Files
        </a>
      </div>
    </LedgerSidebarContent>,
  );
  const content = container.querySelector<HTMLDivElement>(
    '[data-slot="sidebar-content"]',
  )!;
  Object.defineProperty(content, "clientHeight", { value: 200 });
  vi.spyOn(content, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 48, 200),
  );
  return {
    content,
    resize: () => act(() => notifyResize()),
    fade: (edge: "above" | "below") =>
      container.querySelector(`[data-slot="sidebar-scroll-${edge}"]`),
  };
}

describe("the scrollable ledger rail", () => {
  it("updates both hints when the list grows, scrolls, and fits again", () => {
    const { content, resize, fade } = renderContent();
    Object.defineProperty(content, "scrollHeight", {
      configurable: true,
      value: 300,
    });
    resize();
    expect(fade("above")).toBeNull();
    expect(fade("below")).toHaveClass("pointer-events-none");

    content.scrollTop = 40;
    fireEvent.scroll(content);
    expect(fade("above")).toBeInTheDocument();
    expect(fade("below")).toBeInTheDocument();

    content.scrollTop = 100;
    fireEvent.scroll(content);
    expect(fade("above")).toBeInTheDocument();
    expect(fade("below")).toBeNull();

    content.scrollTop = 0;
    Object.defineProperty(content, "scrollHeight", { value: 200 });
    resize();
    expect(fade("above")).toBeNull();
    expect(fade("below")).toBeNull();
  });

  it("reveals the current item once while leaving keyboard focus alone", () => {
    const { content, resize } = renderContent();
    const overview = screen.getByRole("button", { name: "Overview" });
    const files = screen.getByRole("link", { name: "Files" });
    vi.spyOn(files, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 230, 32, 32),
    );

    overview.focus();
    resize();
    expect(content.scrollTop).toBe(62);
    expect(overview).toHaveFocus();

    content.scrollTop = 0;
    fireEvent.scroll(content);
    expect(content.scrollTop).toBe(0);
  });
});
