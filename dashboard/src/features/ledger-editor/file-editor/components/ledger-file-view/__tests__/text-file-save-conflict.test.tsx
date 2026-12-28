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
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CombinedGraphQLErrors, ServerError } from "@apollo/client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { TextFileView } from "../text-file-view";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));
vi.mock("@/common/lib/utils/encode", () => ({
  base64Decode: (value: string) => value,
  base64Encode: (value: string) => value,
  hasUtf8Bom: () => false,
}));
vi.mock("../../../../shared/components/ledger-file-breadcrumb", () => ({
  default: ({ path }: { path: string }) => <span>{path}</span>,
}));
vi.mock("../../../hooks/use-normalized-line-number", () => ({
  useNormalizedLineNumber: (line?: number) => line,
}));
vi.mock("../../../hooks/use-platform", () => ({ useIsMac: () => true }));
vi.mock("../../non-text-file-views", () => ({
  FileMetadataBar: () => null,
  FileActionButtons: ({ actions }: { actions?: ReactNode }) => actions ?? null,
}));
vi.mock("../text-editor", () => ({
  TextEditor: ({
    content,
    readOnly,
    locked,
    setEditedContent,
    onEditorMount,
  }: {
    content: string;
    readOnly?: boolean;
    locked?: boolean;
    setEditedContent?: (value: string) => void;
    onEditorMount?: (editor: { focus: () => void }) => void;
  }) => {
    const input = useRef<HTMLTextAreaElement>(null);
    useEffect(() => {
      onEditorMount?.({ focus: () => input.current?.focus() });
    }, [onEditorMount]);
    return (
      <textarea
        ref={input}
        aria-label="file-source"
        value={content}
        readOnly={Boolean(readOnly || locked)}
        onChange={(event) => setEditedContent?.(event.target.value)}
      />
    );
  },
}));

/**
 * A save another write overtook was a 4-second toast telling the reader to
 * refresh, and both refreshes ended badly: a reload discarded the draft, and
 * Out of date → Refresh kept it bound to the stale revision, so it could
 * never be saved (w2/110). The editor now keeps the draft with a persistent
 * notice, Copy my edit, and Load latest.
 */
type Revision = { content: string; sha: string; size: number };

const OPENED: Revision = { content: "opened\n", sha: "sha-opened", size: 7 };
const LATEST: Revision = {
  content: "opened\n; written by an agent\n",
  sha: "sha-latest",
  size: 30,
};

const conflict = () =>
  new CombinedGraphQLErrors({
    errors: [
      {
        message: "This change conflicts with the current state",
        extensions: { code: "CONFLICT", resource: "File" },
      },
    ],
  });

const gatewayTimeout = () =>
  new ServerError("status 504", {
    response: new Response(null, { status: 504 }),
    bodyText: "<html></html>",
  });
const ledgerUnavailable = () =>
  new CombinedGraphQLErrors({
    errors: [
      {
        message: "Ledger API is temporarily unavailable",
        extensions: { code: "SERVICE_UNAVAILABLE" },
      },
    ],
  });

/**
 * A file view whose parent holds the revision, as Apollo does. `publish`
 * decides when a reloaded revision reaches the view: with the read, or later.
 */
function setup({ publishWithRead = true } = {}) {
  const onSave = vi.fn(
    async (
      _content: string,
      _base: Revision,
    ): Promise<Revision | undefined> => {
      throw conflict();
    },
  );
  const control: { publish?: () => void } = {};
  const onLoadLatest = vi.fn();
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
      const [revision, setRevision] = useState(OPENED);
      control.publish = () => setRevision(LATEST);
      onLoadLatest.mockImplementation(async (check?: unknown) => {
        if (!check && publishWithRead) setRevision(LATEST);
        return LATEST;
      });
      return (
        <TextFileView
          filePath="main.bean"
          fileContent={revision as never}
          onSave={onSave as never}
          onLoadLatest={onLoadLatest as never}
          onDelete={vi.fn()}
          isEditMode={editMode}
          onEnterEditMode={() => void navigate({ search: { editMode: true } })}
          onExitEditMode={() => void navigate({ search: { editMode: false } })}
        />
      );
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([file]),
    history: createMemoryHistory({ initialEntries: ["/file?editMode=true"] }),
  });
  render(<RouterProvider router={router} />);
  return { router, onSave, onLoadLatest, control };
}

const editor = () => screen.getByLabelText("file-source");
const DRAFT = "opened\n; my edit\n";

async function conflictingSave() {
  fireEvent.change(await screen.findByLabelText("file-source"), {
    target: { value: DRAFT },
  });
  fireEvent.click(screen.getByRole("button", { name: "common.save" }));
  return screen.findByRole("alert");
}

beforeEach(() => {
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

describe("TextFileView save conflict", () => {
  it.each([
    ["a lost response", () => new TypeError("Failed to fetch")],
    ["a 504 from a proxy", gatewayTimeout],
    ["SERVICE_UNAVAILABLE", ledgerUnavailable],
    ["a stale revision", conflict],
  ])("adopts the matching latest revision after %s", async (_label, error) => {
    const { onSave, onLoadLatest } = setup();
    const recovered = {
      content: DRAFT,
      sha: "sha-recovered",
      size: DRAFT.length,
    };
    await screen.findByLabelText("file-source");
    onSave.mockRejectedValueOnce(error());
    onLoadLatest.mockResolvedValueOnce(recovered);
    fireEvent.change(editor(), { target: { value: DRAFT } });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));

    await screen.findByRole("button", { name: "ledgerEditor.saved" });
    expect(onLoadLatest).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(editor()).toHaveValue(DRAFT);

    const next = DRAFT + "another edit\n";
    onSave.mockResolvedValueOnce({
      content: next,
      sha: "sha-next",
      size: next.length,
    });
    fireEvent.change(editor(), { target: { value: next } });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await screen.findByRole("button", { name: "ledgerEditor.saved" });
    expect(onSave).toHaveBeenLastCalledWith(next, recovered);
  });

  it("keeps the draft and explains an unverifiable save", async () => {
    const { onSave, onLoadLatest } = setup();
    await screen.findByLabelText("file-source");
    onSave.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    onLoadLatest.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.change(editor(), { target: { value: DRAFT } });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("ledgerEditor.fileSaveUnconfirmed");
    expect(alert).not.toHaveTextContent("ledgerEditor.fileNotSaved");
    expect(editor()).toHaveValue(DRAFT);
  });

  // The ledger service can still be writing it (w23-routine/554).
  it.each([
    ["a lost response", () => new TypeError("Failed to fetch")],
    ["a 504 from a proxy", gatewayTimeout],
    ["SERVICE_UNAVAILABLE", ledgerUnavailable],
  ])(
    "does not say an unchanged file was not saved after %s",
    async (_label, error) => {
      const { onSave, onLoadLatest } = setup();
      await screen.findByLabelText("file-source");
      onSave.mockRejectedValueOnce(error());
      onLoadLatest.mockResolvedValueOnce(OPENED);
      fireEvent.change(editor(), { target: { value: DRAFT } });
      fireEvent.click(screen.getByRole("button", { name: "common.save" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("ledgerEditor.fileSaveUnconfirmed");
      expect(alert).not.toHaveTextContent("ledgerEditor.fileNotSaved");
      expect(editor()).toHaveValue(DRAFT);
    },
  );

  it("keeps the draft in edit mode with a notice that stays", async () => {
    const { router, onSave } = setup();
    const notice = await conflictingSave();

    expect(notice).toHaveTextContent("ledgerEditor.saveConflict");
    expect(editor()).toHaveValue(DRAFT);
    expect(editor()).not.toHaveAttribute("readonly");
    expect(router.state.location.search).toEqual({ editMode: true });
    expect(onSave).toHaveBeenCalledWith(
      DRAFT,
      expect.objectContaining({ sha: "sha-opened" }),
    );

    // Saving again is refused the same way; the notice stays put.
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "ledgerEditor.saveConflict",
    );
    expect(editor()).toHaveValue(DRAFT);
  });

  it("copies the draft, and says so when the clipboard refuses", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    setup();
    const notice = await conflictingSave();
    const copy = within(notice).getByRole("button", {
      name: "ledgerEditor.copyMyEdit",
    });

    fireEvent.click(copy);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("common.copied"),
    );
    expect(writeText).toHaveBeenCalledWith(DRAFT);

    writeText.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(copy);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("common.copyFailed"),
    );
    expect(editor()).toHaveValue(DRAFT);
  });

  it.each(["Cancel", "Escape", "Close"])(
    "returns focus to Load latest and keeps the draft on %s",
    async (dismissal) => {
      const { onLoadLatest } = setup();
      const user = userEvent.setup();
      const notice = await conflictingSave();
      const opener = within(notice).getByRole("button", {
        name: "ledgerEditor.loadLatest",
      });
      await user.click(opener);
      const dialog = await screen.findByRole("dialog", {
        name: "ledgerEditor.loadLatestTitle",
      });
      if (dismissal === "Escape") {
        await user.keyboard("{Escape}");
      } else {
        await user.click(
          within(dialog).getByRole("button", {
            name: dismissal === "Cancel" ? "common.cancel" : "Close",
          }),
        );
      }
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(onLoadLatest).toHaveBeenCalledTimes(1);
      expect(onLoadLatest).toHaveBeenCalledWith(
        expect.objectContaining({ content: DRAFT }),
      );
      expect(editor()).toHaveValue(DRAFT);
      await waitFor(() => expect(opener).toHaveFocus());
    },
  );

  it.each([
    { publishWithRead: true, when: "with the read" },
    { publishWithRead: false, when: "after the read settles" },
  ])(
    "opens the latest revision and saves against it when it arrives $when",
    async ({ publishWithRead }) => {
      const { onSave, onLoadLatest, control } = setup({ publishWithRead });
      const notice = await conflictingSave();
      fireEvent.click(
        within(notice).getByRole("button", { name: "ledgerEditor.loadLatest" }),
      );
      const dialog = await screen.findByRole("dialog");
      await act(async () =>
        fireEvent.click(
          within(dialog).getByRole("button", {
            name: "ledgerEditor.loadLatestConfirm",
          }),
        ),
      );
      expect(onLoadLatest).toHaveBeenCalledTimes(2);
      expect(onLoadLatest).toHaveBeenNthCalledWith(2);

      // The answer itself is shown, never the old file, even before its
      // revision has reached the view.
      await waitFor(() => expect(editor()).toHaveValue(LATEST.content));
      if (!publishWithRead) {
        await act(async () => control.publish!());
        expect(editor()).toHaveValue(LATEST.content);
      }
      expect(screen.queryByRole("alert")).toBeNull();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(editor()).toHaveFocus());

      // The next save goes against the latest revision.
      onSave.mockResolvedValueOnce(undefined);
      fireEvent.change(editor(), {
        target: { value: `${LATEST.content}; my edit\n` },
      });
      fireEvent.click(screen.getByRole("button", { name: "common.save" }));
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
      expect(onSave).toHaveBeenLastCalledWith(
        `${LATEST.content}; my edit\n`,
        expect.objectContaining({ sha: "sha-latest" }),
      );
    },
  );

  it.each([
    ["a different failure", () => new Error("offline"), 0],
    ["different saved content", () => new TypeError("Failed to fetch"), 1],
    ["a 504 and different saved content", gatewayTimeout, 1],
  ])("shows the ordinary failure after %s", async (_label, error, reads) => {
    const { onSave, onLoadLatest } = setup();
    onSave.mockRejectedValueOnce(error());
    fireEvent.change(await screen.findByLabelText("file-source"), {
      target: { value: DRAFT },
    });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(editor()).not.toHaveAttribute("readonly"));
    // Only that it was not saved: no conflict, and nothing to load instead.
    const notice = screen.getByRole("alert");
    expect(notice).toHaveTextContent("ledgerEditor.fileNotSaved");
    expect(notice).not.toHaveTextContent("ledgerEditor.saveConflict");
    expect(
      screen.queryByRole("button", { name: "ledgerEditor.loadLatest" }),
    ).toBeNull();
    expect(onLoadLatest).toHaveBeenCalledTimes(reads);
    expect(editor()).toHaveValue(DRAFT);
  });
});
