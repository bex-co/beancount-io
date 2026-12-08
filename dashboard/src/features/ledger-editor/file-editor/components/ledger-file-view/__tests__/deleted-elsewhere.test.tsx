import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useEffect, useRef, type ReactNode } from "react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { discardFileDrafts } from "../../../../shared/hooks/use-file-drafts";
import { FilesWorkspaceContext } from "../../../../shared/hooks/use-files-workspace";
import LedgerFileView from "../index";

/**
 * The open file deleted in another tab, by a collaborator or an agent: a
 * save was a generic "could not be found" on every try, and Out of date →
 * Refresh swapped the editor, and the edit, for "File not found" (w5/1396).
 * The editor now keeps the edit, says what happened, and offers to save it
 * as a new file.
 */
type Revision = {
  path: string;
  sha: string;
  size: number;
  content: string;
  lastCommitSha: string | null;
  notLoaded?: string[] | null;
};

const PATH = "qa-gone.txt";
const LEDGER = "qa/books";
const OPENED: Revision = {
  path: PATH,
  sha: "sha-opened",
  size: 8,
  content: btoa("opened\n"),
  lastCommitSha: "commit-opened",
};
const DRAFT = "opened\n; my edit\n";

const mocks = vi.hoisted(() => ({
  file: undefined as unknown,
  update: vi.fn(),
  create: vi.fn(),
  refetch: vi.fn(),
  refresh: vi.fn(),
}));

const operationOf = (document: unknown) =>
  (document as { definitions: Array<{ name: { value: string } }> })
    .definitions[0].name.value;

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ query: async () => ({ data: {} }) }),
  useQuery: (document: unknown) =>
    operationOf(document) === "GetLedgerFile"
      ? { data: { getLedgerFile: mocks.file }, refetch: mocks.refetch }
      : { data: { getLedgerErrors: [] } },
  useMutation: (document: unknown) => {
    const name = operationOf(document);
    if (name === "UpdateLedgerFile") return [mocks.update];
    if (name === "CreateLedgerFile") return [mocks.create];
    return [vi.fn()];
  },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock("@/common/hooks/use-file-navigate", () => ({
  useFileNavigate: () => vi.fn(),
}));
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useApolloCacheClear: () => vi.fn(),
  useLedgerWriteRefresh: () => mocks.refresh,
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));
vi.mock("../../../../shared/hooks/use-beancount-suggestions", () => ({
  useBeancountSuggestions: () => undefined,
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

const gone = (code = "NOT_FOUND") =>
  new CombinedGraphQLErrors({
    errors: [
      {
        message:
          code === "NOT_FOUND"
            ? `File ${PATH} does not exist`
            : "This change conflicts with the current state",
        extensions: { code },
      },
    ],
  });

type MutateOptions = {
  variables: { path: string; content: string; sha?: string };
  onCompleted?: (data: Record<string, Revision>) => void;
  onError?: (error: Error) => void;
};

/** A write the server refuses: Apollo calls onError, then rejects. */
const refusedWrite = (error: Error) => async (options: MutateOptions) => {
  options.onError?.(error);
  throw error;
};

function renderView() {
  return render(
    <FilesWorkspaceContext.Provider
      value={{ ledgerId: LEDGER, currentPath: PATH, currentType: "file" }}
    >
      <LedgerFileView ledgerId={LEDGER} filePath={PATH} isEditMode />
    </FilesWorkspaceContext.Provider>,
  );
}

const editor = () => screen.getByLabelText("file-source");
const notice = () =>
  screen.queryByText("ledgerEditor.fileDeletedElsewhere")?.closest("[role]");

function typeDraft() {
  fireEvent.change(editor(), { target: { value: DRAFT } });
}

/** Out of date → Refresh: the file's read answers again, here `null`. */
function refreshFindsFileGone(view: ReturnType<typeof renderView>) {
  mocks.file = null;
  view.rerender(
    <FilesWorkspaceContext.Provider
      value={{ ledgerId: LEDGER, currentPath: PATH, currentType: "file" }}
    >
      <LedgerFileView ledgerId={LEDGER} filePath={PATH} isEditMode />
    </FilesWorkspaceContext.Provider>,
  );
}

beforeEach(() => {
  mocks.file = OPENED;
  mocks.update.mockReset();
  mocks.create.mockReset();
  mocks.refetch.mockReset().mockResolvedValue({ data: {} });
  // A write's cache refresh: the saved revision becomes the file's read.
  mocks.refresh.mockReset().mockImplementation((write?: unknown) => {
    (write as ((cache: unknown) => void) | undefined)?.({
      writeQuery: ({ data }: { data: { getLedgerFile: Revision } }) => {
        mocks.file = data.getLedgerFile;
      },
    });
  });
  vi.mocked(toast.error).mockReset();
});

afterEach(() => {
  discardFileDrafts(LEDGER);
});

describe("a file deleted elsewhere (w5/1396)", () => {
  it("answers a NOT_FOUND save with the deleted-file notice and keeps the edit", async () => {
    mocks.update.mockImplementation(refusedWrite(gone()));
    renderView();
    typeDraft();

    fireEvent.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(notice()).toBeInTheDocument());
    expect(editor()).toHaveValue(DRAFT);
    expect(editor()).not.toHaveAttribute("readonly");
    // Not the generic refusal beside Save, nor a toast.
    expect(screen.queryByText("ledgerEditor.fileNotSaved")).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.queryByText("ledgerEditor.saveConflict")).toBeNull();
    expect(
      within(notice() as HTMLElement).getByRole("button", {
        name: "ledgerEditor.copyMyEdit",
      }),
    ).toBeInTheDocument();
    expect(
      within(notice() as HTMLElement).getByRole("button", {
        name: "ledgerEditor.saveAsNewFile",
      }),
    ).toBeInTheDocument();
  });

  it("saves the edit as a new file once, with exactly its text", async () => {
    mocks.update.mockImplementation(refusedWrite(gone()));
    const created: Revision = {
      ...OPENED,
      sha: "sha-created",
      lastCommitSha: "commit-created",
      content: null as never,
      notLoaded: [],
    };
    mocks.create.mockImplementation(async (options: MutateOptions) => {
      options.onCompleted?.({ createLedgerFile: created });
      return { data: { createLedgerFile: created } };
    });
    renderView();
    typeDraft();
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(notice()).toBeInTheDocument());

    fireEvent.click(
      screen.getByRole("button", { name: "ledgerEditor.saveAsNewFile" }),
    );

    await waitFor(() => expect(notice()).toBeUndefined());
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create.mock.calls[0][0].variables).toMatchObject({
      ledgerId: LEDGER,
      path: PATH,
      content: btoa(DRAFT),
    });
    expect(editor()).toHaveValue(DRAFT);
    expect(screen.getByRole("status")).toHaveTextContent("ledgerEditor.saved");
    expect(mocks.update).toHaveBeenCalledTimes(1);
  });

  it("keeps the editor and the edit when a refresh finds the file gone", async () => {
    const view = renderView();
    typeDraft();

    act(() => refreshFindsFileGone(view));

    expect(screen.queryByText("ledgerEditor.fileNotFound")).toBeNull();
    expect(editor()).toHaveValue(DRAFT);
    expect(notice()).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "ledgerEditor.saveAsNewFile" }),
    ).toBeInTheDocument();
  });

  it("still says File not found when a refresh finds the file gone with no edit", () => {
    const view = renderView();

    act(() => refreshFindsFileGone(view));

    expect(screen.getByText("ledgerEditor.fileNotFound")).toBeInTheDocument();
    expect(screen.queryByLabelText("file-source")).toBeNull();
    expect(notice()).toBeUndefined();
  });

  it("does not overwrite a path that exists again, and offers it as a conflict", async () => {
    mocks.create.mockImplementation(refusedWrite(gone("CONFLICT")));
    const view = renderView();
    typeDraft();
    act(() => refreshFindsFileGone(view));

    // The re-read finds the file someone created there meanwhile.
    const recreated: Revision = {
      ...OPENED,
      sha: "sha-recreated",
      content: btoa("someone else's\n"),
    };
    mocks.refetch.mockImplementation(async () => {
      mocks.file = recreated;
      return { data: { getLedgerFile: recreated } };
    });
    fireEvent.click(
      screen.getByRole("button", { name: "ledgerEditor.saveAsNewFile" }),
    );

    await waitFor(() => expect(mocks.refetch).toHaveBeenCalledTimes(1));
    view.rerender(
      <FilesWorkspaceContext.Provider
        value={{ ledgerId: LEDGER, currentPath: PATH, currentType: "file" }}
      >
        <LedgerFileView ledgerId={LEDGER} filePath={PATH} isEditMode />
      </FilesWorkspaceContext.Provider>,
    );

    expect(
      await screen.findByText("ledgerEditor.saveConflict"),
    ).toBeInTheDocument();
    expect(notice()).toBeUndefined();
    expect(editor()).toHaveValue(DRAFT);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });
});
