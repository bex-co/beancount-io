import {
  act,
  cleanup,
  createEvent,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";

const create = vi.hoisted(() => ({
  mutate: vi.fn(),
  navigate: vi.fn(),
  refresh: vi.fn(async () => ({ data: undefined })),
}));

const blockerState = vi.hoisted(() => ({
  status: "idle" as "idle" | "blocked",
  reset: vi.fn(),
  proceed: vi.fn(),
  shouldBlockFn: null as null | ((args: unknown) => boolean),
  enableBeforeUnload: null as null | boolean | (() => boolean),
}));

vi.mock("@tanstack/react-router", () => ({
  useRouter: () => undefined,
  useHydrated: () => true,
  Link: ({
    children,
    disabled,
  }: {
    children: React.ReactNode;
    disabled?: boolean;
  }) => (
    <a
      href={disabled ? undefined : "#files"}
      role="link"
      aria-disabled={disabled || undefined}
    >
      {children}
    </a>
  ),
  useParams: () => ({
    ledgerOwner: "owner",
    ledgerName: "books",
    _splat: "",
  }),
  useNavigate: () => create.navigate,
  useBlocker: (opts: {
    shouldBlockFn: (args: unknown) => boolean;
    enableBeforeUnload?: boolean | (() => boolean);
  }) => {
    blockerState.shouldBlockFn = opts.shouldBlockFn;
    blockerState.enableBeforeUnload = opts.enableBeforeUnload ?? null;
    return blockerState;
  },
}));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({
    query: create.refresh,
    cache: { evict: () => true, gc: () => [] },
  }),
  useMutation: () => [create.mutate],
  // The folder has been read and holds nothing yet.
  useQuery: () => ({ data: { getLedgerDirContent: [] } }),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));

vi.mock("@/common/lib/errors/error-message", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useErrorMessage: () => (error: unknown) => String(error),
}));

vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "books" }),
}));

// Drafting is writer-only behaviour; this suite is about the draft guard.
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({
    canWrite: true,
    canRead: true,
    isAdmin: false,
  }),
}));

vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: ({
    value,
    onChange,
    options,
  }: {
    value: string;
    onChange?: (value: string | undefined) => void;
    options?: { readOnly?: boolean };
  }) => (
    <textarea
      aria-label="file-content"
      value={value}
      readOnly={options?.readOnly}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));

vi.mock("@/common/lib/editor/monaco-beancount-language-vscode", () => ({
  registerBeancountLanguage: vi.fn(),
}));

vi.mock("@/common/components/page-header", () => ({
  PageHeader: () => <div>header</div>,
}));

vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { toast } from "sonner";
// The workspace around the page: its real new-file row, without the tree's
// router and Apollo reads (the tree has its own tests).
vi.mock(
  "../../shared/components/files-workspace",
  () => import("../../shared/components/__tests__/files-workspace-stub"),
);
vi.mock("../../shared/components/ledger-file-breadcrumb", () => ({
  default: ({ path }: { path?: string }) => <span>{path}</span>,
}));

import CreateFilePage from "../index";

/**
 * A pending Create File accepts no newer name or text: success leaves with
 * exactly the submitted draft, which is what it wrote (w4/247).
 */
describe("CreateFilePage while creating", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    blockerState.shouldBlockFn = null;
  });

  const name = () => screen.getByPlaceholderText("ledgerEditor.nameYourFile");
  const text = () => screen.getByLabelText("file-content");
  // After Enter the name lives on the tree's draft row; renaming reopens it.
  const draftRow = () =>
    document.querySelector<HTMLElement>("[data-draft-file]")!;
  const save = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "ledgerEditor.createFile" }),
    );

  function draft(fileName: string, body: string) {
    fireEvent.change(name(), { target: { value: fileName } });
    fireEvent.keyDown(name(), { key: "Enter" });
    fireEvent.change(text(), { target: { value: body } });
  }

  async function draftAndSave() {
    render(<CreateFilePage />);
    draft("qa-create.txt", "saved revision\n");
    save();
    await waitFor(() => expect(create.mutate).toHaveBeenCalledTimes(1));
  }

  it("locks both fields until the create settles, then leaves once", async () => {
    let finish!: () => void;
    create.mutate.mockImplementation(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    await draftAndSave();

    // The name cannot be reopened, and the text takes nothing new.
    expect(text()).toHaveAttribute("readonly");
    fireEvent.doubleClick(draftRow());
    expect(
      screen.queryByPlaceholderText("ledgerEditor.nameYourFile"),
    ).not.toBeInTheDocument();
    expect(draftRow()).toHaveTextContent("qa-create.txt");
    fireEvent.change(text(), { target: { value: "NEWER unsaved\n" } });
    expect(text()).toHaveValue("saved revision\n");

    await act(async () => finish());
    expect(create.navigate).toHaveBeenCalledTimes(1);
    expect(create.mutate.mock.calls[0]![0].variables.path).toBe(
      "qa-create.txt",
    );
    const next = {
      current: { routeId: "r", pathname: "/f", params: {}, search: {} },
      next: { routeId: "r", pathname: "/o", params: {}, search: {} },
    };
    // View errors can navigate while the saved form is still mounted.
    expect(blockerState.shouldBlockFn?.(next)).toBe(false);
    expect(blockerState.shouldBlockFn?.(next)).toBe(false);
    const beforeUnload = blockerState.enableBeforeUnload;
    expect(
      typeof beforeUnload === "function" ? beforeUnload() : beforeUnload,
    ).toBe(false);

    fireEvent.change(text(), { target: { value: "another revision\n" } });
    expect(blockerState.shouldBlockFn?.(next)).toBe(true);
  });

  it.each([
    { field: "editor", key: "s", modifiers: { metaKey: true } },
    { field: "name", key: "s", modifiers: { ctrlKey: true } },
    { field: "editor", key: "ы", modifiers: { ctrlKey: true } },
    { field: "name", key: "س", modifiers: { ctrlKey: true } },
  ])(
    "suppresses browser Save and creates exactly once for $key from the $field",
    async ({ field, key, modifiers }) => {
      let finish!: () => void;
      create.mutate.mockImplementation(
        () => new Promise<void>((resolve) => (finish = resolve)),
      );
      render(<CreateFilePage />);
      draft("qa-create.txt", "saved revision\n");
      if (field === "name") fireEvent.doubleClick(draftRow());
      const target = field === "editor" ? text() : name();
      target.focus();
      for (const repeat of [false, true, false]) {
        const event = createEvent.keyDown(target, {
          key,
          code: "KeyS",
          ...modifiers,
          repeat,
        });
        fireEvent(target, event);
        expect(event.defaultPrevented).toBe(true);
        expect(create.mutate).toHaveBeenCalledTimes(1);
      }

      await act(async () => finish());
      expect(create.mutate).toHaveBeenCalledWith({
        variables: expect.objectContaining({ path: "qa-create.txt" }),
      });
      expect(create.navigate).toHaveBeenCalledExactlyOnceWith({
        to: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
        params: {
          ledgerOwner: "owner",
          ledgerName: "books",
          branch: "main",
          _splat: "qa-create.txt",
        },
        search: { editMode: true },
      });
    },
  );

  it("suppresses browser Save for a refused name and leaves composing keys alone", () => {
    render(<CreateFilePage />);
    fireEvent.change(name(), { target: { value: "../bad.bean" } });
    const target = name();
    const composing = createEvent.keyDown(target, {
      key: "s",
      metaKey: true,
      isComposing: true,
    });
    fireEvent(target, composing);
    expect(composing.defaultPrevented).toBe(false);

    const saveKey = createEvent.keyDown(target, { key: "s", metaKey: true });
    fireEvent(target, saveKey);
    expect(saveKey.defaultPrevented).toBe(true);
    expect(create.mutate).not.toHaveBeenCalled();
    expect(target).toHaveValue("../bad.bean");
  });

  it.each([
    ["MacIntel", "Meta+S", "⌘S"],
    ["Win32", "Control+S", "Ctrl+S"],
  ])("advertises the Create File shortcut on %s", (platform, keys, hint) => {
    const platformGetter = vi
      .spyOn(window.navigator, "platform", "get")
      .mockReturnValue(platform);
    try {
      render(<CreateFilePage />);
      draft("qa-create.txt", "saved revision\n");
      const button = screen.getByRole("button", {
        name: "ledgerEditor.createFile",
      });
      expect(button).toHaveAttribute("aria-keyshortcuts", keys);
      expect(button).toHaveTextContent(hint);
    } finally {
      platformGetter.mockRestore();
    }
  });

  it("keeps the draft editable after a failed create", async () => {
    create.mutate.mockRejectedValue(new Error("offline"));
    await draftAndSave();

    await waitFor(() => expect(text()).not.toHaveAttribute("readonly"));
    fireEvent.change(text(), { target: { value: "retry revision\n" } });
    expect(text()).toHaveValue("retry revision\n");
    // Why it failed stays in the page, through further typing.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "ledgerEditor.fileNotCreated",
    );
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
    // The name can be changed again.
    fireEvent.doubleClick(draftRow());
    expect(name()).toHaveValue("qa-create.txt");
    expect(name()).not.toHaveAttribute("readonly");
    expect(create.navigate).not.toHaveBeenCalled();
    expect(
      blockerState.shouldBlockFn?.({
        current: { routeId: "r", pathname: "/f", params: {}, search: {} },
        next: { routeId: "r", pathname: "/o", params: {}, search: {} },
      }),
    ).toBe(true);
  });

  it("completes a create whose folder refresh fails afterwards (w4/248)", async () => {
    create.mutate.mockResolvedValue({ data: {} });
    create.refresh.mockRejectedValueOnce(new Error("refresh offline"));
    await draftAndSave();

    await waitFor(() => expect(create.navigate).toHaveBeenCalledTimes(1));
    expect(create.mutate).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });

  /**
   * Leave Without Saving during a pending create reached Journal, then the
   * old success navigated to Files anyway, taking the reader back (w4/304).
   * Leaving unmounts the page, as the route change does.
   */
  describe("after the reader leaves", () => {
    it("lets a held create finish without taking the reader away", async () => {
      let finish!: () => void;
      create.mutate.mockImplementation(
        () => new Promise<void>((resolve) => (finish = resolve)),
      );
      render(<CreateFilePage />);
      draft("qa-create.txt", "saved revision\n");
      save();
      await waitFor(() => expect(create.mutate).toHaveBeenCalledTimes(1));
      cleanup();

      await act(async () => finish());
      expect(create.refresh).toHaveBeenCalled();
      expect(create.navigate).not.toHaveBeenCalled();
      expect(create.mutate).toHaveBeenCalledTimes(1);
    });

    it("does not navigate when the folder refresh lands after leaving", async () => {
      create.mutate.mockResolvedValue({ data: {} });
      let refreshed!: () => void;
      create.refresh.mockImplementationOnce(
        () =>
          new Promise(
            (resolve) => (refreshed = () => resolve({ data: undefined })),
          ),
      );
      await draftAndSave();
      await waitFor(() => expect(create.refresh).toHaveBeenCalled());
      cleanup();

      await act(async () => refreshed());
      expect(create.navigate).not.toHaveBeenCalled();
    });

    it("keeps an older create from redirecting a later draft", async () => {
      let finishOld!: () => void;
      create.mutate.mockImplementationOnce(
        () => new Promise<void>((resolve) => (finishOld = resolve)),
      );
      await draftAndSave();
      cleanup();

      // The reader comes back and starts again before the old save lands.
      render(<CreateFilePage />);
      fireEvent.change(name(), { target: { value: "qa-later.txt" } });
      await act(async () => finishOld());
      expect(create.navigate).not.toHaveBeenCalled();
      expect(name()).toHaveValue("qa-later.txt");
      expect(name()).not.toHaveAttribute("readonly");

      // The later journey's own save still leaves once.
      create.mutate.mockResolvedValueOnce({ data: {} });
      fireEvent.keyDown(name(), { key: "Enter" });
      save();
      await waitFor(() => expect(create.navigate).toHaveBeenCalledTimes(1));
    });
  });
});
