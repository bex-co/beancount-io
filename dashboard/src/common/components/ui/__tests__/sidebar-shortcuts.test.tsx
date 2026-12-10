import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../dialog";
import {
  Sidebar,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "../sidebar";

function SidebarState() {
  const { state, openMobile } = useSidebar();
  return <output>{openMobile ? "drawer open" : state}</output>;
}

function renderSidebar(width = 1440, dialog = false) {
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("matchMedia", undefined);
  render(
    <SidebarProvider>
      <input aria-label="Accounts search" />
      <SidebarTrigger />
      <Sidebar>
        <input aria-label="Sidebar search" />
      </Sidebar>
      <SidebarState />
      {dialog && (
        <Dialog defaultOpen>
          <DialogContent>
            <DialogTitle>New Entry</DialogTitle>
            <DialogDescription>Record a new ledger entry.</DialogDescription>
            <input aria-label="Narration" />
          </DialogContent>
        </Dialog>
      )}
    </SidebarProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("sidebar shortcuts", () => {
  it.each([
    { platform: "MacIntel", use: { metaKey: true }, skip: { ctrlKey: true } },
    { platform: "Win32", use: { ctrlKey: true }, skip: { metaKey: true } },
  ])(
    "uses the primary modifier from a page search on $platform",
    ({ platform, use, skip }) => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      renderSidebar();
      const search = screen.getByRole("textbox", { name: "Accounts search" });
      search.focus();

      expect(fireEvent.keyDown(search, { key: "b", ...skip })).toBe(true);
      expect(screen.getByRole("status")).toHaveTextContent("expanded");
      expect(fireEvent.keyDown(search, { key: "b", ...use })).toBe(false);
      expect(screen.getByRole("status")).toHaveTextContent("collapsed");
      expect(search).toHaveFocus();
    },
  );

  it.each([
    { platform: "MacIntel", modifier: { metaKey: true } },
    { platform: "Win32", modifier: { ctrlKey: true } },
    { platform: "Linux x86_64", modifier: { ctrlKey: true } },
  ])(
    "leaves the browser's bookmarks shortcut alone on $platform",
    ({ platform, modifier }) => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      renderSidebar();
      const search = screen.getByRole("textbox", { name: "Accounts search" });
      search.focus();

      for (const key of ["B", "И"]) {
        expect(
          fireEvent.keyDown(search, {
            key,
            code: "KeyB",
            shiftKey: true,
            ...modifier,
          }),
        ).toBe(true);
        expect(screen.getByRole("status")).toHaveTextContent("expanded");
        expect(search).toHaveFocus();
      }
    },
  );

  it.each([1440, 700])(
    "leaves a dialog and its focus alone at %ipx",
    (width) => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
      renderSidebar(width, true);
      const narration = screen.getByRole("textbox", { name: "Narration" });
      narration.focus();

      expect(fireEvent.keyDown(narration, { key: "b", metaKey: true })).toBe(
        true,
      );
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(screen.getByRole("dialog", { name: "New Entry" })).toBeVisible();
      expect(narration).toHaveFocus();
    },
  );

  it.each([
    { platform: "Win32", modifier: { ctrlKey: true } },
    { platform: "MacIntel", modifier: { metaKey: true } },
  ])("toggles on Cyrillic KeyB on $platform", ({ platform, modifier }) => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    renderSidebar();
    const search = screen.getByRole("textbox", { name: "Accounts search" });
    const key = { key: "и", code: "KeyB", ...modifier };
    search.focus();

    expect(fireEvent.keyDown(search, key)).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent("collapsed");
    expect(fireEvent.keyDown(search, key)).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent("expanded");
    expect(search).toHaveFocus();
  });

  it("still closes its own drawer from content inside it", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    renderSidebar(700);
    const opener = screen.getByRole("button", { name: "Toggle Sidebar" });
    opener.focus();
    fireEvent.keyDown(opener, { key: "b", metaKey: true });
    const drawer = await screen.findByRole("dialog");
    const search = within(drawer).getByRole("textbox", {
      name: "Sidebar search",
    });
    search.focus();

    fireEvent.keyDown(search, { key: "b", metaKey: true });
    await waitFor(() => expect(drawer).not.toBeInTheDocument());
    expect(opener).toHaveFocus();
  });
});
