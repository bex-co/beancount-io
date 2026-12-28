import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TextFileView } from "../text-file-view";

const mockFind = vi.hoisted(() => vi.fn());

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));
vi.mock("@/common/lib/utils/encode", () => ({
  base64Decode: (value: string) => value,
}));
vi.mock("../../../../shared/components/ledger-file-breadcrumb", () => ({
  default: ({ path }: { path: string }) => <span>{path}</span>,
}));
vi.mock("../../../hooks/use-normalized-line-number", () => ({
  useNormalizedLineNumber: (line?: number) => line,
}));
vi.mock("../../../hooks/use-platform", () => ({ useIsMac: () => true }));
vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));
vi.mock("@/common/lib/editor/monaco-beancount-actions", () => ({
  registerEditorShortcuts: vi.fn(),
}));
vi.mock("@/common/components/monaco-editor", async () => {
  const { useEffect, useRef } = await import("react");
  return {
    MonacoEditor: ({
      value,
      options,
      onChange,
      onMount,
    }: {
      value: string;
      options: { readOnly: boolean };
      onChange: (value: string) => void;
      onMount: (editor: unknown, monaco: unknown) => void;
    }) => {
      const inputRef = useRef<HTMLTextAreaElement>(null);
      const initialMount = useRef(onMount);
      useEffect(() => {
        initialMount.current(
          {
            focus: () => inputRef.current?.focus(),
            getDomNode: () => inputRef.current?.parentElement,
            getModel: () => null,
            getValue: () => inputRef.current?.value ?? "",
            hasTextFocus: () => document.activeElement === inputRef.current,
            trigger: mockFind,
            layout: vi.fn(),
            onDidCompositionStart: vi.fn(),
            onDidCompositionEnd: vi.fn(),
          },
          {},
        );
      }, []);
      return (
        <div className="monaco-editor">
          <textarea
            ref={inputRef}
            aria-label="file-source"
            value={value}
            readOnly={options.readOnly}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
      );
    },
  };
});

const OPENED = { content: "original\n", sha: "s", size: 9 };

/**
 * A save keeps the file open for editing and moves it onto the revision it
 * made; nothing typed while it is pending can be lost (w4/241). The file's
 * own read (`reads`) catches up with that revision later, or not at all.
 */
function setup(
  save: (content: string) => Promise<unknown>,
  initialEditMode = true,
) {
  const onSave = vi.fn(save);
  const reads: { next?: (file: typeof OPENED) => void } = {};
  const root = createRootRoute({ component: Outlet });
  const file = createRoute({
    getParentRoute: () => root,
    path: "/file",
    validateSearch: (search: Record<string, unknown>) => ({
      editMode: search.editMode === true || search.editMode === "true",
    }),
    component: function FileRoute() {
      const { editMode } = file.useSearch();
      const navigate = file.useNavigate();
      const [read, setRead] = useState(OPENED);
      reads.next = setRead;
      return (
        <>
          <input aria-label="Search ledgers" />
          <TextFileView
            filePath="notes.txt"
            fileContent={read as never}
            onSave={onSave as never}
            onDelete={vi.fn()}
            isEditMode={editMode}
            onEnterEditMode={() =>
              void navigate({ search: { editMode: true } })
            }
            onExitEditMode={() =>
              void navigate({ search: { editMode: false } })
            }
          />
        </>
      );
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([file]),
    history: createMemoryHistory({
      initialEntries: [initialEditMode ? "/file?editMode=true" : "/file"],
    }),
  });
  render(<RouterProvider router={router} />);
  return { router, onSave, reads };
}

const editor = () => screen.getByLabelText("file-source");

describe("TextFileView edit focus", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockFind.mockClear();
  });

  it.each(["click", "Enter", "Meta+E", "Ctrl+E"])(
    "lets the reader type immediately after entering edit mode with %s",
    async (action) => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(
        action === "Ctrl+E" ? "Win32" : "MacIntel",
      );
      const user = userEvent.setup();
      const { onSave } = setup(async () => {}, false);
      const viewInput = await screen.findByLabelText("file-source");
      expect(viewInput).toHaveAttribute("readonly");
      expect(viewInput).not.toHaveFocus();

      const edit = screen.getByRole("button", { name: "common.edit" });
      if (action === "click") {
        await user.click(edit);
      } else {
        edit.focus();
        if (action === "Enter") await user.keyboard("{Enter}");
        if (action === "Meta+E") await user.keyboard("{Meta>}e{/Meta}");
        if (action === "Ctrl+E") await user.keyboard("{Control>}e{/Control}");
      }

      await screen.findByRole("button", { name: "ledgerEditor.saved" });
      expect(editor()).toBe(viewInput);
      expect(viewInput).toHaveFocus();
      expect(viewInput).not.toHaveAttribute("readonly");
      await user.keyboard("qa");
      expect((viewInput as HTMLTextAreaElement).value).toContain("qa");

      // Done, with edits, asks before they go.
      await user.click(
        screen.getByRole("button", { name: "ledgerEditor.doneEditing" }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: "ledgerEditor.discardChangesTitle",
      });
      await user.click(
        within(dialog).getByRole("button", { name: "common.keepEditing" }),
      );
      await waitFor(() => expect(viewInput).toHaveFocus());
      expect((viewInput as HTMLTextAreaElement).value).toContain("qa");
      expect(onSave).not.toHaveBeenCalled();
    },
  );

  it("enters edit mode on Cyrillic KeyE and focuses the editor", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    setup(async () => {}, false);
    const source = await screen.findByLabelText("file-source");
    expect(source).toHaveAttribute("readonly");

    expect(
      fireEvent.keyDown(source, { key: "у", code: "KeyE", ctrlKey: true }),
    ).toBe(false);
    await waitFor(() => expect(source).not.toHaveAttribute("readonly"));
    expect(source).toHaveFocus();
  });

  it.each([
    {
      platform: "MacIntel",
      primary: { metaKey: true },
      native: { ctrlKey: true },
    },
    {
      platform: "Win32",
      primary: { ctrlKey: true },
      native: { metaKey: true },
    },
  ])(
    "keeps search text in its field and edits from the file on $platform",
    async ({ platform, primary, native }) => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      const { router } = setup(async () => {}, false);
      const source = await screen.findByLabelText("file-source");
      const search = screen.getByRole("textbox", { name: "Search ledgers" });
      search.focus();
      for (const modifier of [primary, native]) {
        expect(fireEvent.keyDown(search, { key: "e", ...modifier })).toBe(true);
        expect(router.state.location.search.editMode).toBe(false);
        expect(source).toHaveAttribute("readonly");
        expect(search).toHaveFocus();
      }
      source.focus();
      expect(fireEvent.keyDown(source, { key: "e", ...primary })).toBe(false);
      await waitFor(() => expect(source).not.toHaveAttribute("readonly"));
      expect(source).toHaveFocus();
    },
  );

  it.each([
    {
      platform: "MacIntel",
      primary: { metaKey: true },
      native: { ctrlKey: true },
      edit: false,
    },
    {
      platform: "MacIntel",
      primary: { metaKey: true },
      native: { ctrlKey: true },
      edit: true,
    },
    {
      platform: "Linux x86_64",
      primary: { ctrlKey: true },
      native: { metaKey: true },
      edit: true,
    },
  ])(
    "uses the primary Find shortcut on $platform with edit=$edit",
    async ({ platform, primary, native, edit }) => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      setup(async () => {}, edit);
      const source = await screen.findByLabelText("file-source");
      source.focus();
      expect(fireEvent.keyDown(source, { key: "f", ...native })).toBe(true);
      expect(mockFind).not.toHaveBeenCalled();
      expect(fireEvent.keyDown(source, { key: "f", ...primary })).toBe(false);
      expect(mockFind).toHaveBeenCalledExactlyOnceWith(
        "keyboard",
        "actions.find",
        {},
      );
    },
  );

  it("starts editing from the file's open More actions menu", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const user = userEvent.setup();
    setup(async () => {}, false);
    const source = await screen.findByLabelText("file-source");
    await user.click(
      screen.getByRole("button", { name: "common.moreActions" }),
    );
    const menu = await screen.findByRole("menu");
    fireEvent.keyDown(menu, { key: "e", metaKey: true });

    await waitFor(() => expect(source).not.toHaveAttribute("readonly"));
    expect(source).toHaveFocus();
  });

  it("goes back to reading the saved text once the edits are discarded", async () => {
    const user = userEvent.setup();
    const { router } = setup(async () => {});
    fireEvent.change(await screen.findByLabelText("file-source"), {
      target: { value: "unsaved\n" },
    });
    await user.click(
      screen.getByRole("button", { name: "ledgerEditor.doneEditing" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "common.discardDraft" }),
    );
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ editMode: false }),
    );
    expect(editor()).toHaveValue("original\n");
    expect(editor()).toHaveAttribute("readonly");
  });
});

describe("TextFileView save lifecycle", () => {
  const revision = (sha: string, content: string) => ({
    sha,
    content,
    size: content.length,
  });
  const type = (value: string) =>
    fireEvent.change(editor(), { target: { value } });
  const save = () =>
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
  const saved = () =>
    screen.findByRole("button", { name: "ledgerEditor.saved" });

  it.each([
    ["US", "s", "KeyS"],
    ["Russian", "ы", "KeyS"],
    ["Persian", "س", "KeyS"],
    ["Dvorak", "s", "Semicolon"],
  ])(
    "saves once and prevents the browser default on %s",
    async (_layout, key, code) => {
      const { onSave } = setup(async (content) => revision("s2", content));
      const source = await screen.findByLabelText("file-source");
      type("edited file\n");

      expect(fireEvent.keyDown(source, { key, code, ctrlKey: true })).toBe(
        false,
      );
      await saved();
      expect(onSave).toHaveBeenCalledExactlyOnceWith(
        "edited file\n",
        expect.objectContaining({ sha: "s" }),
      );
    },
  );

  it("does not save on a different Latin letter or a composing key", async () => {
    const { onSave } = setup(async (content) => revision("s2", content));
    const source = await screen.findByLabelText("file-source");
    type("edited file\n");

    for (const init of [{ key: "o" }, { key: "ы", isComposing: true }]) {
      expect(
        fireEvent.keyDown(source, { code: "KeyS", ctrlKey: true, ...init }),
      ).toBe(true);
    }
    expect(onSave).not.toHaveBeenCalled();
  });

  it("locks the source while saving, then keeps it open and says it is saved", async () => {
    let finish!: () => void;
    const { router, onSave } = setup(
      (content) =>
        new Promise((resolve) => {
          finish = () => resolve(revision("s2", content));
        }),
    );
    await screen.findByLabelText("file-source");
    type("first revision\n");
    save();

    expect(editor()).toHaveAttribute("readonly");
    // Not reading, so no read-only ring flashes around the editor.
    expect(
      document.querySelector('[data-slot="editor-frame"]'),
    ).not.toHaveAttribute("data-read-only");
    type("second revision\n");
    expect(editor()).toHaveValue("first revision\n");

    await act(async () => finish());
    await saved();
    expect(screen.getAllByRole("status").map((s) => s.textContent)).toContain(
      "ledgerEditor.saved",
    );
    expect(editor()).not.toHaveAttribute("readonly");
    // The file's own read is still the old one; the saved text stays.
    expect(editor()).toHaveValue("first revision\n");
    expect(router.state.location.search).toEqual({ editMode: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(
      "first revision\n",
      expect.objectContaining({ sha: "s" }),
    );
  });

  it("saves the next edit against the revision the last save made", async () => {
    let count = 1;
    const { onSave, reads } = setup(async (content) =>
      revision(`s${(count += 1)}`, content),
    );
    await screen.findByLabelText("file-source");
    type("one\n");
    save();
    await saved();
    type("two\n");
    save();
    await saved();
    expect(onSave).toHaveBeenLastCalledWith(
      "two\n",
      expect.objectContaining({ sha: "s2" }),
    );

    // A late read of the first save is older than what is open.
    act(() => reads.next!(revision("s2", "one\n")));
    expect(editor()).toHaveValue("two\n");
    act(() => reads.next!(revision("s3", "two\n")));
    expect(editor()).toHaveValue("two\n");
    // Someone else's later write shows at once: there is no draft.
    act(() => reads.next!(revision("s9", "theirs\n")));
    expect(editor()).toHaveValue("theirs\n");
  });

  it("keeps what is typed before the read catches up with a save", async () => {
    const { reads } = setup(async (content) => revision("s2", content));
    await screen.findByLabelText("file-source");
    type("one\n");
    save();
    await saved();
    type("one\nmore\n");
    act(() => reads.next!(revision("s2", "one\n")));
    expect(editor()).toHaveValue("one\nmore\n");
    // Back to the saved text is not an edit.
    type("one\n");
    await saved();
  });

  it("sends nothing when there is nothing to save", async () => {
    const { onSave } = setup(async (content) => revision("s2", content));
    await screen.findByLabelText("file-source");
    const button = await saved();
    expect(button).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button);
    fireEvent.keyDown(editor(), { key: "s", metaKey: true });
    expect(onSave).not.toHaveBeenCalled();
  });

  it.each([
    ["is refused", () => Promise.reject(new Error("offline"))],
    ["answers no revision", async () => undefined],
  ])("keeps the draft when the save %s", async (_why, answer) => {
    const { router } = setup(answer);
    await screen.findByLabelText("file-source");
    type("unsaved draft\n");
    save();

    await waitFor(() => expect(editor()).not.toHaveAttribute("readonly"));
    expect(editor()).toHaveValue("unsaved draft\n");
    expect(router.state.location.search).toEqual({ editMode: true });
    // Says so where Save is, until the next try.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "ledgerEditor.fileNotSaved",
    );
    type("unsaved draft, longer\n");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "common.save" }),
    ).not.toHaveAttribute("aria-disabled");
  });

  it("clears the failure once a retry saves", async () => {
    let tries = 0;
    setup(async (content) => {
      tries += 1;
      if (tries === 1) throw new Error("offline");
      return revision("s2", content);
    });
    await screen.findByLabelText("file-source");
    type("draft\n");
    save();
    await screen.findByRole("alert");
    save();
    await saved();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("TextFileView with a mouse or trackpad", () => {
  const { matchMedia } = window;
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("pointer: fine"),
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = matchMedia;
  });

  it("opens a writer's file ready to edit, without taking focus", async () => {
    setup(async () => undefined, false);
    const input = await screen.findByLabelText("file-source");
    expect(input).not.toHaveAttribute("readonly");
    expect(input).not.toHaveFocus();
    expect(screen.queryByRole("button", { name: "common.edit" })).toBeNull();
    // There is no reading mode to go back to.
    expect(
      screen.queryByRole("button", { name: "ledgerEditor.doneEditing" }),
    ).toBeNull();
  });

  it("puts the saved text back from the menu, once confirmed", async () => {
    const user = userEvent.setup();
    setup(async () => undefined, false);
    fireEvent.change(await screen.findByLabelText("file-source"), {
      target: { value: "unsaved\n" },
    });
    await user.click(
      screen.getByRole("button", { name: "common.moreActions" }),
    );
    await user.click(
      await screen.findByRole("menuitem", {
        name: "ledgerEditor.discardChanges",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(editor()).toHaveValue("unsaved\n");
    await user.click(
      within(dialog).getByRole("button", { name: "common.discardDraft" }),
    );
    await waitFor(() => expect(editor()).toHaveValue("original\n"));
    await waitFor(() => expect(editor()).toHaveFocus());
  });
});

describe("TextFileView on a phone", () => {
  const { matchMedia } = window;
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width"),
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = matchMedia;
  });

  it("has one Save, under the text, only while editing", async () => {
    setup(async (content) => ({ sha: "s2", content, size: 1 }));
    fireEvent.change(await screen.findByLabelText("file-source"), {
      target: { value: "edited\n" },
    });
    const save = screen.getByRole("button", { name: "common.save" });
    const frame = document.querySelector('[data-slot="editor-frame"]')!;
    expect(
      frame.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(save);
    await screen.findByRole("button", { name: "ledgerEditor.saved" });
    fireEvent.click(
      screen.getByRole("button", { name: "ledgerEditor.doneEditing" }),
    );
    await screen.findByRole("button", { name: "common.edit" });
    expect(
      screen.queryByRole("button", { name: "ledgerEditor.saved" }),
    ).toBeNull();
  });
});
