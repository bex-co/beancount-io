import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EditorProps } from "@monaco-editor/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { toast } from "sonner";

const mocks = vi.hoisted(() => ({
  canWrite: true,
  dark: false,
  fileNavigate: vi.fn(),
  queryOptions: [] as Array<{
    skip?: boolean;
    variables?: { entryHash?: string; ledgerId?: string };
  }>,
  contextData: {
    entry: { meta: { filename: "transactions/sale.bean", lineno: 49 } },
    slice:
      '2025-11-15 * "Sale" "Dispose property — recognize gain"\n  Assets:Property  -1 HOUSE\n',
    sha256sum: "abc123",
    balances_before: null,
    balances_after: null,
  } as Record<string, unknown> | null,
  loading: false,
  error: undefined as Error | undefined,
  deleteMutation: vi.fn(),
  updateMutation: vi.fn(),
  mutationCallCount: 0,
  /** What the source editor was given, one for each render. */
  editorProps: [] as EditorProps[],
}));

vi.mock("@apollo/client/react", () => ({
  useQuery: (_document: unknown, options: { skip?: boolean }) => {
    mocks.queryOptions.push(options);
    return {
      data: mocks.contextData
        ? { getLedgerEntryContext: mocks.contextData }
        : undefined,
      loading: mocks.loading,
      error: mocks.error,
    };
  },
  useMutation: () => {
    mocks.mutationCallCount += 1;
    return [
      mocks.mutationCallCount % 2 === 1
        ? mocks.deleteMutation
        : mocks.updateMutation,
      {},
    ];
  },
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
    "aria-label": ariaLabel,
  }: {
    children: React.ReactNode;
    params: { ledgerOwner: string; ledgerName: string; entryHash?: string };
    "aria-label"?: string;
  }) =>
    params.entryHash ? (
      <a
        data-testid="source-entry-link"
        href={`/ledger/${params.ledgerOwner}/${params.ledgerName}/entry/${params.entryHash}`}
      >
        {children}
      </a>
    ) : (
      <a href="#source" aria-label={ariaLabel}>
        {children}
      </a>
    ),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: mocks.canWrite }),
}));

vi.mock("@/common/hooks/use-file-navigate", () => ({
  useFileNavigate: () => mocks.fileNavigate,
}));

vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useApolloCacheClear: () => vi.fn(),
  useLedgerWriteRefresh: () => vi.fn(),
}));

vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => mocks.dark,
}));

vi.mock("@/common/hooks/use-mobile", () => ({
  useIsMobile: () => false,
}));

vi.mock("@/common/lib/errors/error-message", () => ({
  getErrorMessageKey: (error: Error) =>
    error.message === "network" ? "common.errors.network" : "error.generic",
  useErrorMessage: () => (error: unknown) => String(error),
}));

vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: (props: EditorProps & { ariaLabel: string }) => {
    mocks.editorProps.push(props);
    const { ariaLabel, value, options, onChange, theme } = props;
    return (
      <textarea
        aria-label={ariaLabel}
        data-tab-focus-mode={options?.tabFocusMode}
        data-word-break={options?.wordBreak}
        data-theme={theme}
        value={value}
        readOnly={options?.readOnly}
        onChange={(event) =>
          onChange?.(event.target.value, {} as Parameters<typeof onChange>[1])
        }
      />
    );
  },
}));

vi.mock("@/common/lib/editor/monaco-beancount-language-vscode", () => ({
  registerBeancountLanguage: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { EntryContextPanel } from "../entry-context-panel";

// The post-write error check (w3-routine/640) has its own suite.
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));

describe("EntryContextPanel", () => {
  beforeEach(() => {
    mocks.canWrite = true;
    mocks.dark = false;
    mocks.loading = false;
    mocks.error = undefined;
    mocks.queryOptions.length = 0;
    mocks.editorProps.length = 0;
    mocks.fileNavigate.mockReset();
    mocks.mutationCallCount = 0;
    mocks.deleteMutation.mockReset().mockResolvedValue({ data: {} });
    mocks.updateMutation.mockReset().mockResolvedValue({ data: {} });
    vi.mocked(toast.error).mockClear();
    mocks.contextData = {
      entry: { meta: { filename: "transactions/sale.bean", lineno: 49 } },
      slice:
        '2025-11-15 * "Sale" "Dispose property — recognize gain"\n  Assets:Property  -1 HOUSE\n',
      sha256sum: "abc123",
      balances_before: null,
      balances_after: null,
    };
  });

  it("tabs out of source without editing and can save an indented change", async () => {
    const user = userEvent.setup();
    mocks.contextData = {
      ...mocks.contextData,
      balances_before: {},
      balances_after: {},
    };
    render(
      <EntryContextPanel entryHash="hash-1" ledgerId="open_ledger/example" />,
    );
    const context = screen.getByRole("button", {
      name: "journal.entryContext",
    });
    const source = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "journal.entrySource",
    });
    const deleteButton = screen.getByRole("button", { name: "common.delete" });
    const save = screen.getByRole("button", { name: "common.save" });
    const original = source.value;
    expect(source).toHaveAttribute("data-tab-focus-mode", "true");

    context.focus();
    await user.tab();
    expect(source).toHaveFocus();
    await user.tab({ shift: true });
    expect(context).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(deleteButton).toHaveFocus();
    expect(source).toHaveValue(original);
    expect(screen.queryByText("journal.sourceModified")).toBeNull();
    expect(save).toBeDisabled();

    const posting = "  Assets:Cash  1 USD";
    await user.type(source, `${posting}{Enter}`, {
      initialSelectionStart: original.length,
      initialSelectionEnd: original.length,
    });
    await user.tab();
    expect(deleteButton).toHaveFocus();
    await user.tab();
    expect(save).toHaveFocus();
    await user.keyboard("{Enter}");

    expect(mocks.updateMutation).toHaveBeenCalledExactlyOnceWith({
      variables: {
        ledgerId: "open_ledger/example",
        input: {
          entryHash: "hash-1",
          sha256sum: "abc123",
          newContent: `${original}${posting}\n`,
          requestId: expect.any(String),
        },
      },
    });
  });

  it("queries the exact ledgerId and entryHash", () => {
    render(
      <EntryContextPanel
        entryHash="2f4431f658f3553e73512ea3ebc1a2d4"
        ledgerId="open_ledger/real-estate-example"
      />,
    );

    expect(mocks.queryOptions[0]?.variables).toEqual({
      entryHash: "2f4431f658f3553e73512ea3ebc1a2d4",
      ledgerId: "open_ledger/real-estate-example",
    });
    expect(mocks.queryOptions[0]?.skip).toBe(false);
    expect(screen.getByText("transactions/sale.bean:49")).toBeInTheDocument();
    expect(screen.getByLabelText("journal.entrySource")).toHaveValue(
      '2025-11-15 * "Sale" "Dispose property — recognize gain"\n  Assets:Property  -1 HOUSE\n',
    );
  });

  // Monaco's stock `light` drew the date red and the currency black; the
  // Files editor's Beancount themes colour them as everywhere else (w5/1296).
  it.each([
    [false, "beancount-light"],
    [true, "beancount-dark"],
  ])("shows the source in the Beancount theme (dark: %s)", (dark, theme) => {
    mocks.dark = dark;
    render(
      <EntryContextPanel entryHash="hash-1" ledgerId="open_ledger/example" />,
    );
    expect(screen.getByLabelText("journal.entrySource")).toHaveAttribute(
      "data-theme",
      theme,
    );
  });

  it("shows loading without prior entry content", () => {
    mocks.loading = true;
    mocks.contextData = null;

    render(
      <EntryContextPanel entryHash="hash-a" ledgerId="open_ledger/example" />,
    );

    expect(screen.getByText("journal.loadingEntryContext")).toBeInTheDocument();
    expect(
      screen.queryByLabelText("journal.entrySource"),
    ).not.toBeInTheDocument();
  });

  it("surfaces classified network and missing errors without write controls", () => {
    mocks.canWrite = false;
    mocks.contextData = null;
    mocks.error = new Error("network");

    render(
      <EntryContextPanel entryHash="missing" ledgerId="open_ledger/example" />,
    );

    expect(screen.getByText("common.errors.network")).toBeInTheDocument();
    expect(screen.queryByText("common.delete")).not.toBeInTheDocument();
    expect(screen.queryByText("common.save")).not.toBeInTheDocument();
  });

  it("shows the empty state when the entry has no context", () => {
    mocks.contextData = null;

    render(
      <EntryContextPanel entryHash="gone" ledgerId="open_ledger/example" />,
    );

    expect(screen.getByText("journal.noEntryContext")).toBeInTheDocument();
  });

  it("remounting with a new key clears prior content while loading", () => {
    const { rerender } = render(
      <EntryContextPanel
        key="open_ledger/example:hash-a"
        entryHash="hash-a"
        ledgerId="open_ledger/example"
      />,
    );

    expect(screen.getByLabelText("journal.entrySource")).toBeInTheDocument();

    mocks.loading = true;
    mocks.contextData = null;
    rerender(
      <EntryContextPanel
        key="open_ledger/example:hash-b"
        entryHash="hash-b"
        ledgerId="open_ledger/example"
      />,
    );

    expect(screen.getByText("journal.loadingEntryContext")).toBeInTheDocument();
    expect(
      screen.queryByLabelText("journal.entrySource"),
    ).not.toBeInTheDocument();
  });

  it("keeps readers read-only", () => {
    mocks.canWrite = false;

    render(
      <EntryContextPanel entryHash="hash-1" ledgerId="open_ledger/example" />,
    );

    const source = screen.getByRole("textbox", { name: "journal.entrySource" });
    expect(source).toHaveAttribute("readonly");
    expect(source).toHaveAttribute("data-tab-focus-mode", "true");
    // A Chinese account name stays on one line (w23-routine/580).
    expect(source).toHaveAttribute("data-word-break", "keepAll");
    expect(screen.queryByText("common.delete")).not.toBeInTheDocument();
  });

  describe("the source editor's rows", () => {
    /** Mounts Monaco's part of the panel: its size, and what it tells. */
    const mountEditor = () => {
      const listeners: Record<string, (() => void)[]> = {};
      const on = (event: string) => (listener: () => void) => {
        (listeners[event] ??= []).push(listener);
        return { dispose: () => {} };
      };
      const line = "  Assets:Bank:Checking".padEnd(49) + "-1,234.56 USD";
      const size = { width: 432, contentHeight: 110 };
      const editor = {
        getModel: () => ({
          getLanguageId: () => "beancount",
          getLinesContent: () => [line],
          getOptions: () => ({ tabSize: 2 }),
        }),
        getOption: () => ({
          typicalHalfwidthCharacterWidth: 7,
          typicalFullwidthCharacterWidth: 12,
        }),
        getLayoutInfo: () => ({
          width: size.width,
          viewportColumn: Math.floor((size.width - 12) / 7),
        }),
        getContentHeight: () => size.contentHeight,
        onDidLayoutChange: on("layout"),
        onDidContentSizeChange: on("size"),
        onDidChangeModelContent: on("text"),
      };
      render(
        <EntryContextPanel entryHash="hash-1" ledgerId="open_ledger/example" />,
      );
      const shown = () => mocks.editorProps.at(-1)!;
      act(() =>
        shown().onMount?.(
          editor as never,
          { editor: { EditorOption: { fontInfo: 59 } } } as never,
        ),
      );
      return {
        shown,
        tell: (event: string, next: Partial<typeof size>) => {
          Object.assign(size, next);
          act(() => listeners[event]?.forEach((listener) => listener()));
          return shown().height;
        },
      };
    };

    // w23-routine/582: "-1," ended one row and "234.56 USD" began the next.
    it("keep an amount whole and beside its currency", () => {
      const { shown, tell } = mountEditor();
      // 60 columns reach past the number, not past its currency.
      expect(shown().options).toMatchObject({
        wordWrap: "bounded",
        wordWrapColumn: 48,
        wordWrapBreakAfterCharacters: " \t",
        wordWrapBreakBeforeCharacters: "",
      });
      tell("layout", { width: 500 });
      expect(shown().options?.wordWrap).toBe("on");
    });

    it("give the box its height, within bounds", () => {
      const { shown, tell } = mountEditor();
      expect(shown().height).toBe(110);
      expect(tell("size", { contentHeight: 146 })).toBe(146);
      expect(tell("size", { contentHeight: 128 })).toBe(128);
      expect(tell("size", { contentHeight: 900 })).toBe(420);
      expect(tell("size", { contentHeight: 60 })).toBe(96);
    });

    it("do not bring and remove the page scrollbar by turns", () => {
      const { tell } = mountEditor();
      tell("size", { width: 800, contentHeight: 290 });
      expect(tell("size", { width: 432, contentHeight: 416 })).toBe(416);
      // The page scrollbar takes 10px, where the entry needs two rows fewer.
      expect(tell("size", { width: 422, contentHeight: 398 })).toBe(416);
      expect(tell("size", { contentHeight: 380 })).toBe(416);
      // The box fits again once it is wider, or its text changes.
      expect(tell("layout", { width: 426 })).toBe(380);
      expect(tell("size", { width: 432, contentHeight: 416 })).toBe(416);
      expect(tell("size", { width: 422, contentHeight: 380 })).toBe(416);
      expect(tell("text", { contentHeight: 362 })).toBe(362);
    });
  });

  it("skips the query when asked", () => {
    render(
      <EntryContextPanel
        entryHash="hash-1"
        ledgerId="open_ledger/example"
        skip
      />,
    );

    expect(mocks.queryOptions[0]?.skip).toBe(true);
  });

  it("notifies onDeleted after a confirmed delete", async () => {
    const onDeleted = vi.fn();
    render(
      <EntryContextPanel
        entryHash="hash-1"
        ledgerId="open_ledger/example"
        onDeleted={onDeleted}
      />,
    );

    fireEvent.click(screen.getByText("common.delete"));
    fireEvent.click(await screen.findByText("journal.entryDeleteConfirm"));

    await waitFor(() => {
      expect(mocks.deleteMutation).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(onDeleted).toHaveBeenCalledTimes(1);
    });
  });

  // An identical entry beside this one takes over its hash and its checksum, so
  // a second Delete or Save without the first one's id reached that entry too.
  describe("a repeat after a lost answer (w23-routine/549)", () => {
    const ids = (mutation: typeof mocks.deleteMutation) =>
      mutation.mock.calls.map(
        ([options]) =>
          (options as { variables: { input: { requestId?: string } } })
            .variables.input.requestId,
      );

    beforeEach(() => {
      for (const mutation of [mocks.deleteMutation, mocks.updateMutation]) {
        mutation
          .mockReset()
          .mockRejectedValueOnce(new TypeError("Failed to fetch"))
          .mockResolvedValue({ data: {} });
      }
      render(<EntryContextPanel entryHash="hash-1" ledgerId="alice/books" />);
    });

    it("sends the same delete again, then a new one", async () => {
      fireEvent.click(screen.getByText("common.delete"));
      for (const sent of [1, 2]) {
        fireEvent.click(await screen.findByText("journal.entryDeleteConfirm"));
        await waitFor(() =>
          expect(ids(mocks.deleteMutation)).toHaveLength(sent),
        );
        await waitFor(() =>
          expect(screen.getByText("common.delete")).toBeEnabled(),
        );
      }
      await waitFor(() =>
        expect(screen.queryByText("journal.entryDeleteConfirm")).toBeNull(),
      );
      fireEvent.click(screen.getByText("common.delete"));
      fireEvent.click(await screen.findByText("journal.entryDeleteConfirm"));
      await waitFor(() => expect(ids(mocks.deleteMutation)).toHaveLength(3));

      const [first, second, third] = ids(mocks.deleteMutation);
      expect(first).toEqual(expect.any(String));
      expect(second).toBe(first);
      expect(third).not.toBe(first);
    });

    it("sends the same edit again, and a new one once the text differs", async () => {
      const save = () => screen.getByText("common.save").closest("button")!;
      const saveText = async (text: string, sent: number) => {
        fireEvent.change(
          screen.getByRole("textbox", { name: "journal.entrySource" }),
          { target: { value: text } },
        );
        await waitFor(() => expect(save()).toBeEnabled());
        fireEvent.click(save());
        await waitFor(() =>
          expect(ids(mocks.updateMutation)).toHaveLength(sent),
        );
        await waitFor(() =>
          expect(screen.getByText("common.delete")).toBeEnabled(),
        );
      };
      mocks.updateMutation.mockRejectedValueOnce(
        new TypeError("Failed to fetch"),
      );
      await saveText("5.50", 1);
      await saveText("5.50", 2);
      await saveText("6.00", 3);

      const [first, second, third] = ids(mocks.updateMutation);
      expect(first).toEqual(expect.any(String));
      expect(second).toBe(first);
      expect(third).not.toBe(first);
    });
  });

  describe("deleting an entry that changed elsewhere (w5/1397)", () => {
    const deleteEntry = async () => {
      fireEvent.click(screen.getByText("common.delete"));
      fireEvent.click(await screen.findByText("journal.entryDeleteConfirm"));
      await waitFor(() => {
        expect(mocks.deleteMutation).toHaveBeenCalledTimes(1);
      });
    };

    it.each(["NOT_FOUND", "CONFLICT"])(
      "closes the confirmation and offers Reload on %s, with no error toast",
      async (code) => {
        // An edit elsewhere gives the entry a new hash, so the delete,
        // addressed by the loaded one, misses on every retry.
        mocks.deleteMutation.mockRejectedValue(
          new CombinedGraphQLErrors({
            errors: [
              {
                message: "Entry with ID 'hash-1' not found",
                extensions: { code },
              },
            ],
          }),
        );
        const onDeleted = vi.fn();
        const onSuccess = vi.fn();
        render(
          <EntryContextPanel
            entryHash="hash-1"
            ledgerId="open_ledger/example"
            onDeleted={onDeleted}
            onSuccess={onSuccess}
          />,
        );

        await deleteEntry();

        expect(
          await screen.findByText("journal.entryChangedElsewhereNotDeleted"),
        ).toBeInTheDocument();
        await waitFor(() => {
          expect(
            screen.queryByText("journal.entryDeleteConfirm"),
          ).not.toBeInTheDocument();
        });
        expect(toast.error).not.toHaveBeenCalled();
        expect(onDeleted).not.toHaveBeenCalled();
        expect(onSuccess).not.toHaveBeenCalled();

        fireEvent.click(
          screen.getByRole("button", { name: "journal.reloadEntries" }),
        );
        expect(onSuccess).toHaveBeenCalledTimes(1);
      },
    );

    it("keeps the confirmation open with the error for any other failure", async () => {
      mocks.deleteMutation.mockRejectedValue(new Error("network"));
      render(
        <EntryContextPanel entryHash="hash-1" ledgerId="open_ledger/example" />,
      );

      await deleteEntry();

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith("Error: network");
      });
      expect(
        screen.getByText("journal.entryDeleteConfirm"),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("journal.entryChangedElsewhereNotDeleted"),
      ).not.toBeInTheDocument();
    });
  });

  describe("saving a changed source (w4/251)", () => {
    const edit = () =>
      fireEvent.change(screen.getByLabelText("journal.entrySource"), {
        target: {
          value: '2025-11-15 * "Sale" "edited"\n  Assets:Property  -1 HOUSE\n',
        },
      });

    it("hands the owner the identity the save returned", async () => {
      mocks.updateMutation.mockResolvedValue({
        data: { updateLedgerEntrySourceSlice: { entryHash: "hash-2" } },
      });
      const onSaved = vi.fn();
      render(
        <EntryContextPanel
          entryHash="hash-1"
          ledgerId="open_ledger/example"
          onSaved={onSaved}
        />,
      );
      edit();
      fireEvent.click(screen.getByRole("button", { name: "common.save" }));
      await waitFor(() => expect(onSaved).toHaveBeenCalledWith("hash-2"));
    });

    it("keeps the loaded identity when the save returns none", async () => {
      const onSaved = vi.fn();
      render(
        <EntryContextPanel
          entryHash="hash-1"
          ledgerId="open_ledger/example"
          onSaved={onSaved}
        />,
      );
      edit();
      fireEvent.click(screen.getByRole("button", { name: "common.save" }));
      await waitFor(() => expect(onSaved).toHaveBeenCalledWith("hash-1"));
    });

    it("does not report a failed save", async () => {
      mocks.updateMutation.mockRejectedValue(new Error("offline"));
      const onSaved = vi.fn();
      render(
        <EntryContextPanel
          entryHash="hash-1"
          ledgerId="open_ledger/example"
          onSaved={onSaved}
        />,
      );
      edit();
      fireEvent.click(screen.getByRole("button", { name: "common.save" }));
      await waitFor(() => expect(mocks.updateMutation).toHaveBeenCalled());
      expect(onSaved).not.toHaveBeenCalled();
    });
  });

  // w21/874: Delete on a plugin copy removed the whole amortize series.
  describe("generated copies", () => {
    beforeEach(() => {
      mocks.contextData = {
        entry: { meta: { filename: "main.bean", lineno: 92 } },
        slice:
          '2026-06-01 * "QA Insurer" "car insurance"\n  amortize_months: 3\n',
        sha256sum: "copy123",
        balances_before: null,
        balances_after: null,
        generated_from: "c0d24cb1c47671ad54376da2128742be",
      };
    });

    it.each(["*", "S", "P", "C"])(
      "keeps the plugin notice for a plugin copy of a transaction flagged %s",
      (flag) => {
        mocks.contextData = {
          ...mocks.contextData,
          entry: { flag, meta: { filename: "main.bean", lineno: 92 } },
          slice: `2026-06-01 ${flag} "QA Insurer" "car insurance"\n  amortize_months: 3\n`,
        };
        render(
          <EntryContextPanel
            entryHash="hash-1"
            ledgerId="alice/mcp-agent-eval"
          />,
        );

        expect(screen.getByLabelText("journal.entrySource")).toHaveAttribute(
          "readonly",
        );
        expect(screen.queryByText("common.delete")).not.toBeInTheDocument();
        expect(screen.queryByText("common.save")).not.toBeInTheDocument();
        expect(
          screen.getByText("journal.pluginCopyExplanation"),
        ).toBeInTheDocument();
        expect(
          screen.getByRole("link", { name: "journal.openSourceEntry" }),
        ).toHaveAttribute(
          "href",
          "/ledger/alice/mcp-agent-eval/entry/c0d24cb1c47671ad54376da2128742be",
        );
      },
    );

    it.each(["2026-10-04", "02026/10/004"])(
      "explains padding and links to the read-only copy's pad dated %s",
      (date) => {
        const slice = `${date} pad Assets:Padded Equity:Opening\n`;
        mocks.contextData = {
          ...mocks.contextData,
          entry: { flag: "P", meta: { filename: "main.bean", lineno: 92 } },
          slice,
        };
        render(
          <EntryContextPanel
            entryHash="hash-1"
            ledgerId="alice/mcp-agent-eval"
          />,
        );

        expect(screen.getByLabelText("journal.entrySource")).toHaveValue(slice);
        expect(screen.getByLabelText("journal.entrySource")).toHaveAttribute(
          "readonly",
        );
        expect(screen.queryByText("common.delete")).not.toBeInTheDocument();
        expect(screen.queryByText("common.save")).not.toBeInTheDocument();
        expect(
          screen.getByText("journal.generatedEntryExplanation"),
        ).toBeInTheDocument();
        expect(
          screen.queryByText("journal.pluginCopyExplanation"),
        ).not.toBeInTheDocument();
        expect(
          screen.getByRole("link", { name: "journal.openPad" }),
        ).toHaveAttribute(
          "href",
          "/ledger/alice/mcp-agent-eval/entry/c0d24cb1c47671ad54376da2128742be",
        );
      },
    );

    it("leaves the source pad editable, with no notice", () => {
      mocks.contextData = {
        ...mocks.contextData,
        slice: "2026-10-04 pad Assets:Padded Equity:Opening\n",
        generated_from: null,
      };
      render(
        <EntryContextPanel
          entryHash="hash-1"
          ledgerId="alice/mcp-agent-eval"
        />,
      );

      expect(screen.getByText("common.delete")).toBeInTheDocument();
      expect(
        screen.queryByTestId("entry-generated-copy"),
      ).not.toBeInTheDocument();
    });
  });

  describe("a price from a managed feed", () => {
    beforeEach(() => {
      mocks.contextData = {
        entry: {
          meta: { filename: "https:/beancount.io/prices/BTC-USD", lineno: 7 },
        },
        slice: "2026-09-15 price BTC 76000 USD\n",
        sha256sum: "feed123",
        balances_before: null,
        balances_after: null,
        managed_source: "https://beancount.io/prices/BTC-USD",
      };
    });

    it("offers a writer no edit, save, or delete, and names the feed", () => {
      render(
        <EntryContextPanel entryHash="hash-1" ledgerId="open_ledger/example" />,
      );

      expect(screen.getByLabelText("journal.entrySource")).toHaveAttribute(
        "readonly",
      );
      expect(screen.queryByText("common.delete")).not.toBeInTheDocument();
      expect(screen.queryByText("common.save")).not.toBeInTheDocument();
      expect(
        screen.getByText("journal.managedPriceEntryExplanation"),
      ).toBeInTheDocument();
    });

    it("shows the virtual location without offering to open it as a file", () => {
      render(
        <EntryContextPanel entryHash="hash-1" ledgerId="open_ledger/example" />,
      );

      expect(
        screen.getByText("https:/beancount.io/prices/BTC-USD:7"),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("link", { name: "journal.openEntrySource" }),
      ).not.toBeInTheDocument();
      expect(mocks.fileNavigate).not.toHaveBeenCalled();
    });

    it("trusts the server's answer, not the shape of the path", () => {
      // A path that merely looks like a virtual key is still an ordinary file
      // when the ledger does not name a managed source for it.
      mocks.contextData = { ...mocks.contextData, managed_source: null };
      render(
        <EntryContextPanel entryHash="hash-1" ledgerId="open_ledger/example" />,
      );

      expect(screen.getByText("common.delete")).toBeInTheDocument();
    });

    it("leaves an ordinary price entry in a repository file editable", () => {
      mocks.contextData = {
        ...mocks.contextData,
        entry: { meta: { filename: "prices/btc.bean", lineno: 3 } },
        managed_source: null,
      };
      render(
        <EntryContextPanel entryHash="hash-1" ledgerId="open_ledger/example" />,
      );

      expect(screen.getByLabelText("journal.entrySource")).not.toHaveAttribute(
        "readonly",
      );
      expect(screen.getByText("common.delete")).toBeInTheDocument();
      expect(
        screen.queryByText("journal.managedPriceEntryExplanation"),
      ).not.toBeInTheDocument();
    });
  });
});
