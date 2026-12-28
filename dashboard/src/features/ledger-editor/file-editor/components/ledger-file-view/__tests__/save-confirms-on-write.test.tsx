import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { CombinedGraphQLErrors, ServerError } from "@apollo/client/errors";
import LedgerFileView from "../index";

/**
 * A file save says it saved as soon as the write lands. The new-error check
 * revalidates the whole ledger, so it runs behind the success message instead
 * of holding it back (w1/m41).
 */
const state = vi.hoisted(() => ({
  mutate: vi.fn(),
  report: vi.fn(),
  refresh: vi.fn(),
  onSave: undefined as
    | undefined
    | ((content: string, base: unknown) => Promise<void>),
  onLoadLatest: undefined as
    | undefined
    | ((check: {
        content: string;
        base?: string;
        error: unknown;
      }) => Promise<unknown>),
  file: undefined as unknown,
  /** What the ledger holds when the file is read again. */
  latest: undefined as unknown,
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => [], report: state.report }),
}));
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({
    query: async () => ({ data: { getLedgerFile: state.latest } }),
  }),
  useQuery: () => ({
    data: {
      getLedgerFile: {
        path: "main.bean",
        sha: "seed-sha",
        size: 12,
        content: btoa("; qa-20261102\n"),
      },
      getLedgerErrors: [],
    },
  }),
  useMutation: () => [state.mutate],
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
}));
vi.mock("@/common/hooks/use-file-navigate", () => ({
  useFileNavigate: () => vi.fn(),
}));
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useApolloCacheClear: () => vi.fn(),
  useLedgerWriteRefresh: () => state.refresh,
}));
vi.mock("../file-content-view", () => ({
  FileContentView: (props: {
    fileContent: unknown;
    onSave: (content: string, base: unknown) => Promise<unknown>;
    onLoadLatest: typeof state.onLoadLatest;
  }) => {
    state.onSave = props.onSave;
    state.onLoadLatest = props.onLoadLatest;
    state.file = props.fileContent;
    return null;
  },
}));

type Revision = {
  sha: string;
  lastCommitSha: string | null;
  notLoaded?: string[];
};
type MutateOptions = {
  variables: { content: string };
  onCompleted?: (data: { updateLedgerFile: Revision }) => unknown;
  onError?: (error: Error) => void;
};

const NEW_REVISION: Revision = { sha: "new-sha", lastCommitSha: "new-commit" };

/** A mutation that lands: Apollo calls onCompleted, then resolves. */
const landedWrite =
  (revision: Revision = NEW_REVISION) =>
  async (options: MutateOptions) => {
    options.onCompleted?.({ updateLedgerFile: revision });
    return { data: { updateLedgerFile: revision } };
  };

/** Saves, and answers the revision the editor is told the save made. */
async function save() {
  render(<LedgerFileView ledgerId="qa/books" filePath="main.bean" />);
  let answer: unknown;
  await act(async () => {
    answer = await state.onSave!("; qa-20261102 edited\n", state.file);
  });
  return answer;
}

beforeEach(() => {
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  state.mutate.mockReset();
  state.report.mockReset();
  state.refresh.mockReset();
  state.latest = undefined;
});

describe("saving a file", () => {
  it("keeps the unloaded paths visible until a successful save reports none", async () => {
    state.mutate.mockImplementationOnce(
      landedWrite({
        ...NEW_REVISION,
        notLoaded: ["draft.bean", "nested/2026.bean"],
      }),
    );
    state.mutate.mockImplementation(landedWrite());
    render(<LedgerFileView ledgerId="qa/books" filePath="draft.bean" />);

    await act(async () => state.onSave!("; first edit\n", state.file));
    expect(screen.getByRole("alert").querySelectorAll("p")).toHaveLength(2);

    await act(async () => state.onSave!("; second edit\n", state.file));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("confirms the save and finishes before the new-error check answers", async () => {
    // The check never settles: a save that waited on it would never finish.
    state.report.mockReturnValue(new Promise<boolean>(() => {}));
    state.mutate.mockImplementation(landedWrite());

    // The open file's own Save says it landed, from the revision it gets.
    expect(await save()).toEqual({
      ...NEW_REVISION,
      content: btoa("; qa-20261102 edited\n"),
    });
    expect(toast.success).not.toHaveBeenCalled();
    expect(state.report).toHaveBeenCalledTimes(1);
    expect(state.refresh).toHaveBeenCalledTimes(1);
  });

  it("confirms with a toast once the saved file is no longer open", async () => {
    state.report.mockResolvedValue(false);
    let land!: () => void;
    state.mutate.mockImplementation(async (options: MutateOptions) => {
      await new Promise<void>((resolve) => (land = resolve));
      return landedWrite()(options);
    });
    const view = render(
      <LedgerFileView ledgerId="qa/books" filePath="main.bean" />,
    );
    const saving = state.onSave!("; qa-20261102 edited\n", state.file);
    view.rerender(
      <LedgerFileView ledgerId="qa/books" filePath="prices.bean" />,
    );
    await act(async () => {
      land();
      await saving;
    });
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it("still confirms the save when the check then warns about a new error", async () => {
    // The hook shows the warning itself and returns true.
    state.report.mockResolvedValue(true);
    state.mutate.mockImplementation(landedWrite());

    expect(await save()).toMatchObject(NEW_REVISION);
    expect(state.report).toHaveBeenCalledWith([]);
  });

  it("neither confirms nor checks a write that failed", async () => {
    state.mutate.mockImplementation(async (options: MutateOptions) => {
      options.onError?.(new Error("sha mismatch"));
      return { data: undefined };
    });

    // No revision: the open editor keeps the draft and says why itself.
    expect(await save()).toBeUndefined();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(state.report).not.toHaveBeenCalled();
    expect(state.refresh).not.toHaveBeenCalled();
  });

  it("says in a toast that a file no longer open was not saved", async () => {
    let fail!: () => void;
    state.mutate.mockImplementation(async (options: MutateOptions) => {
      await new Promise<void>((resolve) => (fail = resolve));
      options.onError?.(new Error("offline"));
      return { data: undefined };
    });
    const view = render(
      <LedgerFileView ledgerId="qa/books" filePath="main.bean" />,
    );
    const saving = state.onSave!("; qa-20261102 edited\n", state.file);
    view.rerender(
      <LedgerFileView ledgerId="qa/books" filePath="prices.bean" />,
    );
    await act(async () => {
      fail();
      await saving;
    });
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("main.bean"),
    );
  });

  // The look after a lost answer says how it went, once, for a file that is
  // no longer open (w23-routine/554).
  it.each([
    ["may not have been saved", "the file is unchanged", "seed-sha"],
    ["wasn't saved", "another write changed it", "other-sha"],
  ])("says a closed file %s when %s", async (words, _, sha) => {
    const lost = new ServerError("status 504", {
      response: new Response(null, { status: 504 }),
      bodyText: "<html></html>",
    });
    state.mutate.mockImplementation(async (options: MutateOptions) => {
      options.onError?.(lost);
      throw lost;
    });
    state.latest = { path: "main.bean", sha, size: 12, content: btoa("other") };
    const view = render(
      <LedgerFileView ledgerId="qa/books" filePath="main.bean" />,
    );
    const { onSave, onLoadLatest, file } = state;
    view.rerender(
      <LedgerFileView ledgerId="qa/books" filePath="prices.bean" />,
    );
    await act(async () => {
      await onSave!("; edited\n", file).catch(() => undefined);
    });
    expect(toast.error).not.toHaveBeenCalled();

    await act(async () => {
      await onLoadLatest!({
        content: btoa("; edited\n"),
        base: "seed-sha",
        error: lost,
      });
    });
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining(words));
  });

  // The editor explains a conflict in place, with the draft (w2/110); a
  // toast telling the reader to refresh would also discard it.
  it("leaves a conflicting save to the editor instead of a toast", async () => {
    const conflict = new CombinedGraphQLErrors({
      errors: [{ message: "conflict", extensions: { code: "CONFLICT" } }],
    });
    state.mutate.mockImplementation(async (options: MutateOptions) => {
      options.onError?.(conflict);
      throw conflict;
    });

    render(<LedgerFileView ledgerId="qa/books" filePath="main.bean" />);
    let failure: unknown;
    await act(async () => {
      failure = await state.onSave!("; qa-20261102 edited\n", state.file).catch(
        (error: unknown) => error,
      );
    });

    expect(failure).toBe(conflict);
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(state.refresh).not.toHaveBeenCalled();
  });

  it("keeps the saved file instead of downloading it again", async () => {
    state.report.mockResolvedValue(false);
    state.mutate.mockImplementation(landedWrite());

    await save();

    const sent = state.mutate.mock.calls[0][0].variables.content;
    const write = state.refresh.mock.calls[0][0];
    const cache = { writeQuery: vi.fn() };
    write(cache);
    expect(cache.writeQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        variables: { ledgerId: "qa/books", path: "main.bean" },
        data: {
          getLedgerFile: { ...NEW_REVISION, content: sent },
        },
      }),
    );
  });

  it("downloads the file when the write did not say which commit it made", async () => {
    // Writing the old commit back would label the saved file with it.
    state.report.mockResolvedValue(false);
    state.mutate.mockImplementation(
      landedWrite({ sha: "new-sha", lastCommitSha: null }),
    );

    await save();

    expect(state.refresh).toHaveBeenCalledWith(undefined);
  });
});
