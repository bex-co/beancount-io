import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en";
import de from "@/i18n/locales/de";
import {
  renderLedgerNavigation,
  renderWithLedgerNavigation as render,
} from "@/test/render-ledger-navigation";

const mocks = vi.hoisted(() => ({
  canWrite: true,
  isMobile: false,
  language: null as "en" | "de" | null,
  fileNavigate: vi.fn(),
  navigateThroughRouter: false,
  queryOptions: [] as Array<{ skip?: boolean }>,
  contextData: {
    entry: { meta: { filename: "main.bean", lineno: 42 } },
    slice: '2024-01-01 * "Payee" "Narration"\n  Assets:Cash  -10 USD\n',
    sha256sum: "abc123",
    balances_before: null,
    balances_after: null,
  } as Record<string, unknown> | null,
  loading: false,
  error: undefined as Error | undefined,
  deleteMutation: vi.fn(),
  updateMutation: vi.fn(),
  mutationCallCount: 0,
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
  // The dialog calls useMutation for the delete slice first and the update
  // slice second; hook order is stable, so odd calls are the delete mutation.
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

vi.mock("@/common/hooks/use-translations", async () => {
  const { default: english } = await import("@/i18n/locales/en");
  const { default: german } = await import("@/i18n/locales/de");
  return {
    useTranslations: () => ({
      t: (key: string, params?: Record<string, string>) => {
        if (!mocks.language) {
          return params?.entry ? `${key} ${params.entry}` : key;
        }
        const messages = mocks.language === "en" ? english : german;
        const text = messages[key] ?? key;
        return text.replace(
          /\{(\w+)\}/g,
          (placeholder, name: string) => params?.[name] ?? placeholder,
        );
      },
      i18n: { language: mocks.language ?? "en" },
    }),
  };
});

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: mocks.canWrite }),
}));

vi.mock("@/common/hooks/use-file-navigate", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/common/hooks/use-file-navigate")>();
  return {
    useFileNavigate: () => {
      const navigate = actual.useFileNavigate();
      return mocks.navigateThroughRouter ? navigate : mocks.fileNavigate;
    },
  };
});

vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useApolloCacheClear: () => vi.fn(),
  useLedgerWriteRefresh: () => vi.fn(),
}));

vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));

vi.mock("@/common/hooks/use-mobile", () => ({
  useIsMobile: () => mocks.isMobile,
}));

vi.mock("@/common/lib/errors/error-message", () => ({
  getErrorMessageKey: () => "error.generic",
  useErrorMessage: () => (error: unknown) => String(error),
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
      aria-label="entry-source"
      value={value}
      readOnly={options?.readOnly}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

vi.mock("@/common/lib/editor/monaco-beancount-language-vscode", () => ({
  registerBeancountLanguage: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { toast } from "sonner";
import { EntryContextDialog } from "../entry-context-dialog";

const entry = {
  entry_hash: "hash-1",
  type: "Transaction",
} as never;

describe("EntryContextDialog", () => {
  beforeEach(() => {
    mocks.canWrite = true;
    mocks.isMobile = false;
    mocks.language = null;
    mocks.loading = false;
    mocks.error = undefined;
    mocks.queryOptions.length = 0;
    mocks.fileNavigate.mockReset();
    mocks.navigateThroughRouter = false;
    mocks.mutationCallCount = 0;
    mocks.deleteMutation.mockReset().mockResolvedValue({ data: {} });
    mocks.updateMutation.mockReset().mockResolvedValue({ data: {} });
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
    mocks.contextData = {
      entry: { meta: { filename: "main.bean", lineno: 42 } },
      slice: '2024-01-01 * "Payee" "Narration"\n  Assets:Cash  -10 USD\n',
      sha256sum: "abc123",
      balances_before: null,
      balances_after: null,
    };
  });

  function renderEntryDialog(row = entry) {
    return renderLedgerNavigation(
      <EntryContextDialog
        open
        onOpenChange={vi.fn()}
        entry={row}
        ledgerId="alice/books"
      />,
      "journal",
      "?time=2015-11-18&account=Assets",
    );
  }

  it("links to the entry page without the journal filters", async () => {
    const { router } = await renderEntryDialog();
    const link = screen.getByRole("link", { name: "journal.openEntryPage" });
    expect(link).toHaveAttribute("href", "/ledger/alice/books/entry/hash-1");
    await userEvent.click(link);
    await waitFor(() =>
      expect(router.state.location.href).toBe(
        "/ledger/alice/books/entry/hash-1",
      ),
    );
  });

  it.each([true, false])(
    "links to the encoded file and line without closing the dialog on modified clicks (writer: %s)",
    async (canWrite) => {
      mocks.canWrite = canWrite;
      mocks.contextData = {
        ...mocks.contextData,
        entry: { meta: { filename: "records/July #1.bean", lineno: 42 } },
      };
      const onOpenChange = vi.fn();
      const { router } = await renderLedgerNavigation(
        <EntryContextDialog
          open
          onOpenChange={onOpenChange}
          entry={entry}
          ledgerId="alice/books"
        />,
        "journal",
      );
      const link = screen.getByRole("link", {
        name: "journal.openEntrySource",
      });
      const editor = screen.getByLabelText("entry-source");
      if (canWrite) {
        fireEvent.change(editor, { target: { value: "Unsaved source" } });
      }
      expect(link).toHaveAttribute(
        "href",
        `/ledger/alice/books/files/blob/main/records/July%20%231.bean?editMode=${canWrite}&lineNumber=42`,
      );

      for (const init of [
        { metaKey: true },
        { ctrlKey: true },
        { button: 1 },
      ]) {
        expect(fireEvent.click(link, init)).toBe(true);
        expect(router.state.location.pathname).toBe(
          "/ledger/alice/books/journal",
        );
        expect(screen.getByRole("dialog")).toBeVisible();
        expect(
          screen.queryByRole("button", { name: "journal.keepEditing" }),
        ).toBeNull();
      }
      if (canWrite) expect(editor).toHaveValue("Unsaved source");
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(mocks.fileNavigate).not.toHaveBeenCalled();
    },
  );

  it("opens the source after one confirmation to discard a draft", async () => {
    mocks.navigateThroughRouter = true;
    const { router } = await renderEntryDialog();
    const user = userEvent.setup();
    fireEvent.change(screen.getByLabelText("entry-source"), {
      target: { value: "Unsaved source" },
    });
    await user.click(
      screen.getByRole("link", { name: "journal.openEntrySource" }),
    );
    await user.click(
      screen.getByRole("button", { name: "journal.discardEntryEdit" }),
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(
        "/ledger/alice/books/files/blob/main/main.bean",
      );
    });
    expect(router.state.location.search).toMatchObject({
      editMode: true,
      lineNumber: 42,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the source link for a plugin copy alongside its own entry page", async () => {
    mocks.contextData = { ...mocks.contextData, generated_from: "source-hash" };
    await renderEntryDialog();
    expect(
      screen.getByRole("link", { name: "journal.openSourceEntry" }),
    ).toHaveAttribute("href", expect.stringContaining("/entry/source-hash"));
    expect(
      screen.getByRole("link", { name: "journal.openEntryPage" }),
    ).toHaveAttribute("href", "/ledger/alice/books/entry/hash-1");
  });

  it("copies the absolute entry URL and announces it inside the dialog", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    try {
      await renderEntryDialog();
      const dialog = within(screen.getByRole("dialog"));
      await user.click(
        dialog.getByRole("button", { name: "journal.copyLink" }),
      );
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/ledger/alice/books/entry/hash-1`,
      );
      expect(dialog.getByRole("status")).toHaveTextContent(
        "common.copiedToClipboard",
      );

      writeText.mockRejectedValueOnce(new Error("Permission denied"));
      await user.click(
        dialog.getByRole("button", { name: "journal.copyLink" }),
      );
      await waitFor(() =>
        expect(dialog.getByRole("status")).toHaveTextContent(
          "common.copyFailed",
        ),
      );
    } finally {
      writeText.mockRestore();
    }
  });

  it.each(["generated row", "discovered document", "failed context read"])(
    "does not offer an entry link for a %s",
    async (kind) => {
      if (kind === "discovered document") {
        mocks.contextData = {
          ...mocks.contextData,
          document_file: "receipt.txt",
        };
      } else if (kind === "failed context read") {
        mocks.contextData = null;
        mocks.error = new Error("Read failed");
      }
      await renderEntryDialog(
        kind === "generated row"
          ? ({
              entry_hash: "",
              flag: "S",
              directive_type: "Transaction",
            } as never)
          : entry,
      );
      expect(
        screen.queryByRole("link", { name: "journal.openEntryPage" }),
      ).toBeNull();
      expect(
        screen.queryByRole("button", { name: "journal.copyLink" }),
      ).toBeNull();
    },
  );

  it("describes the dialog by the entry it shows, without a Radix warning", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(
      <EntryContextDialog
        open
        onOpenChange={vi.fn()}
        entry={
          {
            entry_hash: "hash-1",
            directive_type: "Transaction",
            date: "2024-01-01",
            payee: "Cafe",
            narration: "Coffee",
          } as never
        }
        ledgerId="open_ledger/example"
      />,
    );

    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
      "journal.entryContextDescription 2024-01-01 · Cafe · Coffee",
    );
    const warnings = [...consoleError.mock.calls, ...consoleWarn.mock.calls]
      .flat()
      .join(" ");
    expect(warnings).not.toMatch(/Missing `Description`|aria-describedby/);
    consoleError.mockRestore();
    consoleWarn.mockRestore();
  });

  it("navigates to a resolved source location for writers via keyboard", async () => {
    const user = userEvent.setup();
    render(
      <EntryContextDialog
        open
        onOpenChange={vi.fn()}
        entry={entry}
        ledgerId="open_ledger/example"
      />,
    );

    const source = screen.getByRole("link", {
      name: "journal.openEntrySource",
    });
    source.focus();
    await user.keyboard("{Enter}");
    expect(mocks.fileNavigate).toHaveBeenCalledWith(
      "open_ledger/example",
      "file",
      "main.bean",
      { lineNumber: 42, editMode: true },
    );
  });

  it("exposes balances as a named disclosure with Enter/Space", async () => {
    mocks.contextData = {
      entry: { meta: { filename: "transactions/invoicing.bean", lineno: 10 } },
      slice: '2026-01-09 * "Northwind Traders" "January retainer"\n',
      sha256sum: "abc123",
      balances_before: {
        "Income:Consulting": { number: "-6000", currency: "USD" },
        "Assets:Receivable:Northwind": { number: "6000", currency: "USD" },
      },
      balances_after: {
        "Income:Consulting": { number: "-12000", currency: "USD" },
        "Assets:Receivable:Northwind": { number: "12000", currency: "USD" },
      },
    };
    const user = userEvent.setup();
    render(
      <EntryContextDialog
        open
        onOpenChange={vi.fn()}
        entry={entry}
        ledgerId="open_ledger/example"
      />,
    );

    const toggle = screen.getByRole("button", {
      name: "journal.entryContext",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const regionId = toggle.getAttribute("aria-controls");
    expect(regionId).toBeTruthy();
    expect(document.getElementById(regionId!)).toBeNull();

    await user.keyboard("{Tab}"); // close button first in dialog
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(regionId!)).toBeInTheDocument();
    expect(screen.getAllByText("Income:Consulting").length).toBeGreaterThan(0);
    expect(screen.getByText("-6,000 USD")).toBeInTheDocument();
    expect(screen.getByText("6,000 USD")).toBeInTheDocument();
    for (const amount of [
      "-6,000 USD",
      "6,000 USD",
      "-12,000 USD",
      "12,000 USD",
    ]) {
      const isolated = screen.getByText(amount);
      expect(isolated.tagName).toBe("BDI");
      expect(isolated).toHaveAttribute("dir", "ltr");
      expect(isolated).toHaveStyle({ unicodeBidi: "isolate" });
    }

    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById(regionId!)).toBeNull();
  });

  it("shows an unavailable location instead of a clickable :0", () => {
    mocks.contextData = {
      entry: { meta: null },
      slice: "source",
      sha256sum: "abc123",
      balances_before: null,
      balances_after: null,
    };

    render(
      <EntryContextDialog
        open
        onOpenChange={vi.fn()}
        entry={entry}
        ledgerId="open_ledger/example"
      />,
    );

    expect(
      screen.getByText("journal.entryLocationUnavailable"),
    ).toBeInTheDocument();
    expect(screen.queryByText(":0")).not.toBeInTheDocument();
  });

  it("keeps source readable for readers without mutation controls", () => {
    mocks.canWrite = false;

    render(
      <EntryContextDialog
        open
        onOpenChange={vi.fn()}
        entry={entry}
        ledgerId="open_ledger/example"
      />,
    );

    const editor = screen.getByLabelText("entry-source");
    expect(editor).toHaveAttribute("readonly");
    expect(screen.queryByText("common.delete")).not.toBeInTheDocument();
    expect(screen.queryByText("common.save")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("link", { name: "journal.openEntrySource" }),
    );
    expect(mocks.fileNavigate).toHaveBeenCalledWith(
      "open_ledger/example",
      "file",
      "main.bean",
      { lineNumber: 42, editMode: false },
    );
  });

  it("returns focus to the originating control on Escape and Close", async () => {
    const user = userEvent.setup();
    const opener = document.createElement("button");
    opener.textContent = "Open entry";
    document.body.appendChild(opener);
    const openerRef = { current: opener };
    const fallback = document.createElement("div");
    fallback.tabIndex = -1;
    document.body.appendChild(fallback);
    const fallbackRef = { current: fallback };
    const onOpenChange = vi.fn();

    const { rerender } = render(
      <EntryContextDialog
        open
        onOpenChange={onOpenChange}
        entry={entry}
        ledgerId="open_ledger/example"
        returnFocusRef={openerRef}
        fallbackFocusRef={fallbackRef}
      />,
    );

    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);

    rerender(
      <EntryContextDialog
        open={false}
        onOpenChange={onOpenChange}
        entry={entry}
        ledgerId="open_ledger/example"
        returnFocusRef={openerRef}
        fallbackFocusRef={fallbackRef}
      />,
    );

    await waitFor(() => {
      expect(opener).toHaveFocus();
    });

    opener.remove();
    fallback.remove();
  });

  it("focuses the caller fallback when the opener is gone", async () => {
    const user = userEvent.setup();
    const opener = document.createElement("button");
    opener.textContent = "Open entry";
    document.body.appendChild(opener);
    const openerRef = { current: opener };
    const fallback = document.createElement("div");
    fallback.tabIndex = -1;
    document.body.appendChild(fallback);
    const fallbackRef = { current: fallback };
    const onOpenChange = vi.fn();

    const { rerender } = render(
      <EntryContextDialog
        open
        onOpenChange={onOpenChange}
        entry={entry}
        ledgerId="open_ledger/example"
        returnFocusRef={openerRef}
        fallbackFocusRef={fallbackRef}
      />,
    );

    await user.keyboard("{Escape}");
    opener.remove();
    openerRef.current = null;

    rerender(
      <EntryContextDialog
        open={false}
        onOpenChange={onOpenChange}
        entry={entry}
        ledgerId="open_ledger/example"
        returnFocusRef={openerRef}
        fallbackFocusRef={fallbackRef}
      />,
    );

    await waitFor(() => {
      expect(fallback).toHaveFocus();
    });

    fallback.remove();
  });

  it("does not restore opener focus after source navigation", async () => {
    const user = userEvent.setup();
    const opener = document.createElement("button");
    opener.textContent = "Open entry";
    document.body.appendChild(opener);
    const openerRef = { current: opener };
    const onOpenChange = vi.fn();

    const { rerender } = render(
      <EntryContextDialog
        open
        onOpenChange={onOpenChange}
        entry={entry}
        ledgerId="open_ledger/example"
        returnFocusRef={openerRef}
      />,
    );

    await user.click(
      screen.getByRole("link", { name: "journal.openEntrySource" }),
    );
    expect(mocks.fileNavigate).toHaveBeenCalled();

    rerender(
      <EntryContextDialog
        open={false}
        onOpenChange={onOpenChange}
        entry={entry}
        ledgerId="open_ledger/example"
        returnFocusRef={openerRef}
      />,
    );

    await waitFor(() => {
      expect(opener).not.toHaveFocus();
    });

    opener.remove();
  });

  describe("generated padding entries", () => {
    const generatedEntry = {
      entry_hash: "hash-pad",
      directive_type: "Transaction",
      flag: "P",
      date: "2024-02-01",
      narration: "(Padding inserted for Balance of 10.00 USD)",
      postings: [
        {
          account: "Assets:Cash",
          units: { number: "10.00", currency: "USD" },
        },
        {
          account: "Equity:Opening-Balances",
          units: { number: "-10.00", currency: "USD" },
        },
      ],
    } as never;

    // A generated entry has no source directive, so its context read answers
    // NOT_FOUND; the dialog explains that instead of a dead-end error.
    const notFound = (message = "Entry with ID 'hash-pad' not found") =>
      new CombinedGraphQLErrors({
        errors: [{ message, extensions: { code: "NOT_FOUND" } }],
      });
    const readWasMade = () =>
      mocks.queryOptions.length > 0 &&
      mocks.queryOptions.every((options) => !options.skip);

    beforeEach(() => {
      mocks.contextData = null;
      mocks.error = notFound();
    });

    it("renders the read-only generated panel when the source read finds none", () => {
      render(
        <EntryContextDialog
          open
          onOpenChange={vi.fn()}
          entry={generatedEntry}
          ledgerId="open_ledger/example"
        />,
      );

      expect(readWasMade()).toBe(true);
      expect(
        screen.getByText("journal.generatedEntryTitle"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("journal.generatedEntryExplanation"),
      ).toBeInTheDocument();
      expect(screen.getByText("2024-02-01")).toBeInTheDocument();
      // The dialog's heading names the entry; the panel repeats it in place.
      expect(
        screen.getByRole("heading", {
          name: "(Padding inserted for Balance of 10.00 USD)",
        }),
      ).toBeInTheDocument();
      expect(
        screen.getAllByText("(Padding inserted for Balance of 10.00 USD)"),
      ).toHaveLength(2);
      expect(screen.getByText("Assets:Cash")).toBeInTheDocument();
      expect(screen.getByText("10.00 USD")).toBeInTheDocument();
      expect(screen.getByText("Equity:Opening-Balances")).toBeInTheDocument();
      expect(screen.getByText("-10.00 USD")).toBeInTheDocument();
      expect(
        screen.queryByText("journal.noEntryContext"),
      ).not.toBeInTheDocument();
      // No "could not be found" error, and no Try Again that could never
      // find a source.
      expect(screen.queryByText("error.generic")).not.toBeInTheDocument();
      expect(screen.queryByText("common.tryAgain")).not.toBeInTheDocument();
    });

    it("offers no source, edit, or delete affordances even for writers", () => {
      mocks.canWrite = true;

      render(
        <EntryContextDialog
          open
          onOpenChange={vi.fn()}
          entry={generatedEntry}
          ledgerId="open_ledger/example"
        />,
      );

      expect(screen.queryByLabelText("entry-source")).not.toBeInTheDocument();
      expect(screen.queryByText("common.save")).not.toBeInTheDocument();
      expect(screen.queryByText("common.delete")).not.toBeInTheDocument();
      expect(
        screen.queryByText("journal.entryLocation"),
      ).not.toBeInTheDocument();
    });

    /**
     * Clamping an account journal to a time range also generates an opening
     * balance (`S`) and a conversion (`C`). Neither exists in the ledger text,
     * so asking for their source answered NOT_FOUND and the dialog dead-ended.
     */
    const summarizationEntry = {
      entry_hash: "hash-summarize",
      directive_type: "Transaction",
      flag: "S",
      date: "2026-01-31",
      narration: "Opening balance for 'Assets:Brokerage:ACME' (Summarization)",
      postings: [
        {
          account: "Assets:Brokerage:ACME",
          units: { number: "150", currency: "ACME" },
        },
        {
          account: "Equity:Opening-Balances",
          units: { number: "-10230.00", currency: "USD" },
        },
        {
          account: "Assets:Brokerage:ACME",
          units: { number: "100", currency: "ACME" },
        },
        {
          account: "Equity:Opening-Balances",
          units: { number: "-8460.00", currency: "USD" },
        },
      ],
    } as never;

    const conversionEntry = {
      entry_hash: "hash-conversion",
      directive_type: "Transaction",
      flag: "C",
      date: "2016-12-31",
      narration: "Conversion for -0.01663 USD",
      postings: [
        {
          account: "Equity:Conversions:Current",
          units: { number: "0.01663", currency: "USD" },
        },
      ],
    } as never;

    const stockOpeningEntry = {
      ...(summarizationEntry as object),
      date: "2025-08-31",
      postings: [
        {
          account: "Assets:Brokerage:ACME",
          units: { number: "150", currency: "ACME" },
        },
        {
          account: "Equity:Opening-Balances",
          units: { number: "-10230.00", currency: "USD" },
        },
      ],
    } as never;

    const generatedCases = [
      {
        flag: "P",
        entry: generatedEntry,
        explanation: "journal.generatedEntryExplanation",
        // Amounts in the reader's language, every source digit kept (w2/119).
        rows: {
          en: [
            ["Assets:Cash", "10.00 USD"],
            ["Equity:Opening-Balances", "-10.00 USD"],
          ],
          de: [
            ["Assets:Cash", "10,00 USD"],
            ["Equity:Opening-Balances", "-10,00 USD"],
          ],
        },
      },
      {
        flag: "S",
        entry: stockOpeningEntry,
        explanation: "journal.generatedOpeningExplanation",
        rows: {
          en: [
            ["Assets:Brokerage:ACME", "150 ACME"],
            ["Equity:Opening-Balances", "-10,230.00 USD"],
          ],
          de: [
            ["Assets:Brokerage:ACME", "150 ACME"],
            ["Equity:Opening-Balances", "-10.230,00 USD"],
          ],
        },
      },
      {
        flag: "C",
        entry: conversionEntry,
        explanation: "journal.generatedConversionExplanation",
        rows: {
          en: [["Equity:Conversions:Current", "0.01663 USD"]],
          de: [["Equity:Conversions:Current", "0,01663 USD"]],
        },
      },
    ];

    for (const language of ["en", "de"] as const) {
      it.each(generatedCases)(
        `names the generated $flag table and its columns in ${language} when its read finds no source`,
        ({ entry: generated, explanation, rows: byLanguage }) => {
          mocks.language = language;
          const rows = byLanguage[language];
          const messages = language === "en" ? en : de;
          render(
            <EntryContextDialog
              open
              onOpenChange={vi.fn()}
              entry={generated}
              ledgerId="open_ledger/stock-example"
            />,
          );

          const table = screen.getByRole("table", {
            name: messages["journal.postings"],
          });
          const heading = screen.getByRole("heading", {
            name: messages["journal.postings"],
            level: 3,
          });
          expect(table).toHaveAttribute("aria-labelledby", heading.id);
          expect(heading.id).not.toBe("");
          const headers = within(table).getAllByRole("columnheader");
          expect(headers.map((header) => header.textContent)).toEqual([
            messages["common.accountColumn"],
            messages["journal.unitsHeader"],
          ]);
          for (const header of headers) {
            expect(header.tagName).toBe("TH");
            expect(header).toHaveAttribute("scope", "col");
          }
          expect(
            within(table)
              .getAllByRole("row")
              .slice(1)
              .map((row) =>
                within(row)
                  .getAllByRole("cell")
                  .map((cell) => cell.textContent),
              ),
          ).toEqual(rows);
          for (const [, amount] of rows) {
            const isolated = within(table).getByText(amount);
            expect(isolated.tagName).toBe("BDI");
            expect(isolated).toHaveAttribute("dir", "ltr");
            expect(isolated).toHaveStyle({ unicodeBidi: "isolate" });
          }
          expect(screen.getByText(messages[explanation])).toBeVisible();
          expect(readWasMade()).toBe(true);
          expect(mocks.deleteMutation).not.toHaveBeenCalled();
          expect(mocks.updateMutation).not.toHaveBeenCalled();
          expect(mocks.fileNavigate).not.toHaveBeenCalled();
          for (const name of [
            messages["journal.openEntrySource"],
            messages["common.save"],
            messages["common.delete"],
          ]) {
            expect(
              screen.queryByRole("button", { name }),
            ).not.toBeInTheDocument();
          }
          expect(
            screen.queryByLabelText("entry-source"),
          ).not.toBeInTheDocument();
        },
      );
    }

    it("keeps sparse generated units blank and the heading association stable on an entry change", () => {
      mocks.language = "en";
      const props = {
        open: true,
        onOpenChange: vi.fn(),
        ledgerId: "open_ledger/stock-example",
      };
      const { rerender } = render(
        <EntryContextDialog
          {...props}
          entry={
            {
              ...(stockOpeningEntry as object),
              postings: [{ account: "Assets:Brokerage:ACME" }],
            } as never
          }
        />,
      );
      const table = screen.getByRole("table", { name: "Postings" });
      const row = within(table).getAllByRole("row")[1];
      expect(
        within(row)
          .getAllByRole("cell")
          .map((cell) => cell.textContent),
      ).toEqual(["Assets:Brokerage:ACME", ""]);

      // Another entry remounts the panel, so the table is named by the new
      // entry's own Postings heading.
      rerender(<EntryContextDialog {...props} entry={conversionEntry} />);
      expect(screen.getByRole("table", { name: "Postings" })).toHaveAttribute(
        "aria-labelledby",
        screen.getByRole("heading", { name: "Postings", level: 3 }).id,
      );
      expect(screen.getByText("0.01663 USD")).toBeInTheDocument();
      expect(
        screen.queryByText("Assets:Brokerage:ACME"),
      ).not.toBeInTheDocument();
      expect(readWasMade()).toBe(true);
      expect(mocks.deleteMutation).not.toHaveBeenCalled();
      expect(mocks.updateMutation).not.toHaveBeenCalled();
    });

    it("returns focus to the generated opening control after Escape", async () => {
      const user = userEvent.setup();
      const opener = document.createElement("button");
      opener.textContent = "2025-08-31";
      document.body.appendChild(opener);
      const props = {
        onOpenChange: vi.fn(),
        entry: stockOpeningEntry,
        ledgerId: "open_ledger/stock-example",
        returnFocusRef: { current: opener },
      };
      const { rerender } = render(<EntryContextDialog {...props} open />);

      try {
        await user.keyboard("{Escape}");
        expect(props.onOpenChange).toHaveBeenCalledWith(false);
        rerender(<EntryContextDialog {...props} open={false} />);
        await waitFor(() => expect(opener).toHaveFocus());
        expect(screen.queryByRole("table")).not.toBeInTheDocument();
        expect(mocks.deleteMutation).not.toHaveBeenCalled();
        expect(mocks.updateMutation).not.toHaveBeenCalled();
      } finally {
        opener.remove();
      }
    });

    it("explains a generated opening balance its read finds no source for", () => {
      render(
        <EntryContextDialog
          open
          onOpenChange={vi.fn()}
          entry={summarizationEntry}
          ledgerId="open_ledger/stock-example"
        />,
      );

      expect(readWasMade()).toBe(true);
      expect(
        screen.getByText("journal.generatedOpeningExplanation"),
      ).toBeInTheDocument();
      // Not the padding wording — an S row is not a pad.
      expect(
        screen.queryByText("journal.generatedEntryExplanation"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText("journal.noEntryContext"),
      ).not.toBeInTheDocument();
      // All four supplied postings are shown.
      expect(screen.getAllByText("Assets:Brokerage:ACME")).toHaveLength(2);
      expect(screen.getByText("150 ACME")).toBeInTheDocument();
      expect(screen.getByText("-10,230.00 USD")).toBeInTheDocument();
      expect(screen.getByText("100 ACME")).toBeInTheDocument();
      expect(screen.getByText("-8,460.00 USD")).toBeInTheDocument();
    });

    it("offers a writer no source, edit or delete on a generated opening balance", () => {
      mocks.canWrite = true;

      render(
        <EntryContextDialog
          open
          onOpenChange={vi.fn()}
          entry={summarizationEntry}
          ledgerId="open_ledger/stock-example"
        />,
      );

      expect(screen.queryByLabelText("entry-source")).not.toBeInTheDocument();
      expect(screen.queryByText("common.save")).not.toBeInTheDocument();
      expect(screen.queryByText("common.delete")).not.toBeInTheDocument();
      expect(
        screen.queryByText("journal.entryLocation"),
      ).not.toBeInTheDocument();
    });

    it("explains a generated conversion in its own words", () => {
      render(
        <EntryContextDialog
          open
          onOpenChange={vi.fn()}
          entry={conversionEntry}
          ledgerId="open_ledger/example"
        />,
      );

      expect(readWasMade()).toBe(true);
      expect(
        screen.getByText("journal.generatedConversionExplanation"),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("journal.generatedOpeningExplanation"),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText("Equity:Conversions:Current"),
      ).toBeInTheDocument();
      expect(screen.getByText("0.01663 USD")).toBeInTheDocument();
    });

    it("reports a missing source as missing for any other flag", () => {
      render(
        <EntryContextDialog
          open
          onOpenChange={vi.fn()}
          entry={{ ...(summarizationEntry as object), flag: "T" } as never}
          ledgerId="open_ledger/example"
        />,
      );

      // Only P, S and C are explained as generated; for anything else a
      // NOT_FOUND is a genuinely missing source and keeps its error.
      expect(readWasMade()).toBe(true);
      expect(screen.getByText("error.generic")).toBeInTheDocument();
      expect(
        screen.queryByText("journal.generatedEntryTitle"),
      ).not.toBeInTheDocument();
    });

    // w5/1254: the API accepts any capital letter as a flag (w21/652), so a
    // reader may write an S, P or C entry. The flag alone hid its source,
    // Save and Delete behind "This opening balance was generated…".
    const writtenCases = [
      {
        flag: "S",
        entry: summarizationEntry,
        explanation: "journal.generatedOpeningExplanation",
      },
      {
        flag: "P",
        entry: generatedEntry,
        explanation: "journal.generatedEntryExplanation",
      },
      {
        flag: "C",
        entry: conversionEntry,
        explanation: "journal.generatedConversionExplanation",
      },
    ];

    it.each(writtenCases)(
      "opens a $flag entry the reader wrote with its source, Save and Delete",
      async ({ flag, entry: written, explanation }) => {
        const user = userEvent.setup();
        const slice = `2026-11-20 ${flag} "written with flag ${flag}"\n  Assets:Cash  -9.00 EUR\n  Income:Dividends  9.00 EUR\n`;
        mocks.error = undefined;
        mocks.contextData = {
          entry: { meta: { filename: "main.bean", lineno: 95 } },
          slice,
          sha256sum: "sha-written",
          balances_before: null,
          balances_after: null,
          generated_from: null,
        };

        render(
          <EntryContextDialog
            open
            onOpenChange={vi.fn()}
            entry={written}
            ledgerId="open_ledger/example"
          />,
        );

        expect(readWasMade()).toBe(true);
        expect(screen.getByText("main.bean:95")).toBeInTheDocument();
        expect(screen.getByLabelText("entry-source")).toHaveValue(slice);
        expect(screen.getByLabelText("entry-source")).not.toHaveAttribute(
          "readonly",
        );
        expect(screen.getByText("common.save")).toBeInTheDocument();
        expect(screen.queryByText(explanation)).not.toBeInTheDocument();
        expect(
          screen.queryByText("journal.generatedEntryTitle"),
        ).not.toBeInTheDocument();

        await user.click(screen.getByText("common.delete"));
        await user.click(await screen.findByText("journal.entryDeleteConfirm"));
        await waitFor(() => {
          expect(mocks.deleteMutation).toHaveBeenCalledWith({
            variables: {
              ledgerId: "open_ledger/example",
              input: {
                entryHash: (written as { entry_hash: string }).entry_hash,
                sha256sum: "sha-written",
                requestId: expect.any(String),
              },
            },
          });
        });
      },
    );

    it.each(writtenCases)(
      "shows the usual loading state, not a generated verdict, while a $flag entry's read is pending",
      ({ entry: pending, explanation }) => {
        mocks.error = undefined;
        mocks.loading = true;

        render(
          <EntryContextDialog
            open
            onOpenChange={vi.fn()}
            entry={pending}
            ledgerId="open_ledger/example"
          />,
        );

        expect(
          screen.getByText("journal.loadingEntryContext"),
        ).toBeInTheDocument();
        expect(screen.queryByText(explanation)).not.toBeInTheDocument();
        expect(
          screen.queryByText("journal.generatedEntryTitle"),
        ).not.toBeInTheDocument();
      },
    );

    it.each(writtenCases)(
      "explains a $flag row a plugin ledger refuses to find a source for",
      ({ entry: refused, explanation }) => {
        // A ledger with a rewriting plugin words its "not found" as a refusal
        // (`entryNotResolvableError` in the ledger service).
        mocks.error = new CombinedGraphQLErrors({
          errors: [
            {
              message:
                "Operation 'edit' not allowed: this entry is generated or modified by a fava plugin",
              extensions: { code: "OPERATION_NOT_ALLOWED" },
            },
          ],
        });

        render(
          <EntryContextDialog
            open
            onOpenChange={vi.fn()}
            entry={refused}
            ledgerId="open_ledger/example"
          />,
        );

        expect(screen.getByText(explanation)).toBeInTheDocument();
        expect(screen.queryByText("error.generic")).not.toBeInTheDocument();
      },
    );

    it("lists a generated entry's postings once on a phone, in the preview", () => {
      mocks.isMobile = true;
      try {
        render(
          <EntryContextDialog
            open
            onOpenChange={vi.fn()}
            entry={generatedEntry}
            ledgerId="open_ledger/example"
          />,
        );

        expect(
          screen.getByText("journal.generatedEntryExplanation"),
        ).toBeInTheDocument();
        expect(screen.getAllByText("Assets:Cash")).toHaveLength(1);
        expect(screen.getAllByText("10.00 USD")).toHaveLength(1);
        expect(screen.queryByRole("table")).not.toBeInTheDocument();
      } finally {
        mocks.isMobile = false;
      }
    });

    it("leaves an ordinary row with no metadata on the source path", () => {
      mocks.contextData = null;

      render(
        <EntryContextDialog
          open
          onOpenChange={vi.fn()}
          entry={
            {
              ...(summarizationEntry as object),
              flag: "*",
              meta: null,
            } as never
          }
          ledgerId="open_ledger/example"
        />,
      );

      // Missing metadata alone must not classify a row as generated.
      expect(mocks.queryOptions.some((options) => options.skip)).toBe(false);
      expect(
        screen.queryByText("journal.generatedOpeningExplanation"),
      ).not.toBeInTheDocument();
    });

    it("still queries and reports errors for ordinary entries", () => {
      mocks.contextData = null;
      mocks.error = new Error("boom");

      render(
        <EntryContextDialog
          open
          onOpenChange={vi.fn()}
          entry={entry}
          ledgerId="open_ledger/example"
        />,
      );

      expect(mocks.queryOptions.some((options) => options.skip)).toBe(false);
      expect(screen.getByText("error.generic")).toBeInTheDocument();
      expect(
        screen.queryByText("journal.generatedEntryTitle"),
      ).not.toBeInTheDocument();
    });
  });

  it("shows Save and Delete for writers", () => {
    render(
      <EntryContextDialog
        open
        onOpenChange={vi.fn()}
        entry={entry}
        ledgerId="open_ledger/example"
      />,
    );

    expect(screen.getByText("common.delete")).toBeInTheDocument();
    expect(screen.getByText("common.save")).toBeInTheDocument();
    expect(screen.getByLabelText("entry-source")).not.toHaveAttribute(
      "readonly",
    );
  });

  describe("delete confirmation", () => {
    function renderDialog(onOpenChange = vi.fn()) {
      render(
        <EntryContextDialog
          open
          onOpenChange={onOpenChange}
          entry={entry}
          ledgerId="open_ledger/example"
        />,
      );
      return { onOpenChange };
    }

    it("opens a confirmation on Delete without mutating", async () => {
      const user = userEvent.setup();
      renderDialog();

      await user.click(screen.getByText("common.delete"));

      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      expect(screen.getByText("journal.entryDeleteTitle")).toBeInTheDocument();
      expect(
        screen.getByText("journal.entryDeleteDescription"),
      ).toBeInTheDocument();
      expect(mocks.deleteMutation).not.toHaveBeenCalled();
    });

    it("cancel deletes nothing, keeps the dialog open, and refocuses Delete", async () => {
      const user = userEvent.setup();
      const { onOpenChange } = renderDialog();
      const deleteButton = screen.getByText("common.delete");

      await user.click(deleteButton);
      await screen.findByRole("alertdialog");
      await user.click(screen.getByText("journal.entryDeleteCancel"));

      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(mocks.deleteMutation).not.toHaveBeenCalled();
      // The Entry Context dialog itself is untouched.
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.getByText("common.delete")).toBeInTheDocument();
      expect(screen.getByText("main.bean:42")).toBeInTheDocument();
      await waitFor(() => {
        expect(deleteButton).toHaveFocus();
      });
    });

    it("Escape cancels rather than confirms and refocuses Delete", async () => {
      const user = userEvent.setup();
      const { onOpenChange } = renderDialog();
      const deleteButton = screen.getByText("common.delete");

      await user.click(deleteButton);
      await screen.findByRole("alertdialog");
      await user.keyboard("{Escape}");

      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(mocks.deleteMutation).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(deleteButton).toHaveFocus();
      });
    });

    it("confirm deletes exactly the entry shown, exactly once", async () => {
      const user = userEvent.setup();
      const { onOpenChange } = renderDialog();

      await user.click(screen.getByText("common.delete"));
      await user.click(await screen.findByText("journal.entryDeleteConfirm"));

      await waitFor(() => {
        expect(mocks.deleteMutation).toHaveBeenCalledTimes(1);
      });
      expect(mocks.deleteMutation).toHaveBeenCalledWith({
        variables: {
          ledgerId: "open_ledger/example",
          input: {
            entryHash: "hash-1",
            sha256sum: "abc123",
            requestId: expect.any(String),
          },
        },
      });
      await waitFor(() => {
        expect(onOpenChange).toHaveBeenCalledWith(false);
      });
    });

    it("cannot issue two deletions under rapid repeated activation", async () => {
      let resolveDelete!: (value: unknown) => void;
      const pending = new Promise((resolve) => {
        resolveDelete = resolve;
      });
      const user = userEvent.setup();
      renderDialog();
      mocks.deleteMutation.mockReturnValue(pending);

      await user.click(screen.getByText("common.delete"));
      const confirm = await screen.findByText("journal.entryDeleteConfirm");
      // Two synchronous activations while the first deletion is in flight.
      fireEvent.click(confirm);
      fireEvent.click(confirm);

      expect(mocks.deleteMutation).toHaveBeenCalledTimes(1);
      resolveDelete({ data: {} });
      await waitFor(() => {
        expect(mocks.deleteMutation).toHaveBeenCalledTimes(1);
      });
    });

    it("keeps the confirmation open when the deletion fails", async () => {
      mocks.deleteMutation.mockRejectedValue(new Error("boom"));
      const user = userEvent.setup();
      const { onOpenChange } = renderDialog();

      await user.click(screen.getByText("common.delete"));
      await user.click(await screen.findByText("journal.entryDeleteConfirm"));

      await waitFor(() => {
        expect(mocks.deleteMutation).toHaveBeenCalledTimes(1);
      });
      // The failure surfaces as a toast; both dialogs stay open so the user
      // can retry or cancel.
      await waitFor(() => {
        expect(toast.error).toHaveBeenCalled();
      });
      expect(screen.getByRole("alertdialog")).toBeInTheDocument();
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.getByText("journal.entryDeleteConfirm")).not.toBeDisabled();
    });

    it("offers no confirmation to read-only users, who see no Delete", async () => {
      mocks.canWrite = false;
      const user = userEvent.setup();
      renderDialog();

      expect(screen.queryByText("common.delete")).not.toBeInTheDocument();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

      // Keyboard traversal across the read-only dialog must never reach a
      // deletion path.
      await user.tab();
      expect(mocks.deleteMutation).not.toHaveBeenCalled();
    });
  });
});

describe("EntryContextDialog unsaved edits (w3-routine/565)", () => {
  function Harness() {
    const [open, setOpen] = useState(true);
    const opener = useRef<HTMLButtonElement>(null);
    return (
      <>
        <button ref={opener} type="button" onClick={() => setOpen(true)}>
          reopen
        </button>
        <EntryContextDialog
          open={open}
          onOpenChange={setOpen}
          entry={entry}
          ledgerId="open_ledger/example"
          returnFocusRef={opener}
        />
      </>
    );
  }

  const source = () => screen.getByLabelText("entry-source");
  const edit = () =>
    fireEvent.change(source(), {
      target: { value: `${source().getAttribute("value") ?? ""} ; qa draft` },
    });
  const confirmation = () =>
    screen.queryByRole("dialog", { name: "journal.discardEntryEditTitle" });

  const exits = {
    "the Close button": () =>
      userEvent.click(screen.getByRole("button", { name: "Close" })),
    Escape: () => userEvent.keyboard("{Escape}"),
    "an outside click": async () => {
      // Radix arms its outside-pointer listener a tick after opening, then
      // dismisses on a pointerdown on the overlay.
      await new Promise((resolve) => setTimeout(resolve, 0));
      fireEvent.pointerDown(
        document.querySelector('[data-slot="dialog-overlay"]')!,
      );
    },
    "Open source": () =>
      userEvent.click(
        screen.getByRole("link", { name: "journal.openEntrySource" }),
      ),
  };

  beforeEach(() => {
    mocks.canWrite = true;
    mocks.language = null;
    mocks.fileNavigate.mockReset();
    mocks.contextData = {
      entry: { meta: { filename: "main.bean", lineno: 42 } },
      slice: '2024-01-01 * "Payee" "Narration"\n  Assets:Cash  -10 USD\n',
      sha256sum: "abc123",
      balances_before: null,
      balances_after: null,
    };
  });

  it.each(Object.entries(exits))(
    "asks before %s drops an edit, and Keep editing keeps it",
    async (_exit, leave) => {
      render(<Harness />);
      edit();
      const edited = (source() as HTMLTextAreaElement).value;

      await leave();

      expect(
        await screen.findByText("journal.discardEntryEditDescription"),
      ).toBeInTheDocument();
      expect(confirmation()).toBeInTheDocument();
      expect(mocks.fileNavigate).not.toHaveBeenCalled();

      await userEvent.click(
        screen.getByRole("button", { name: "journal.keepEditing" }),
      );
      await waitFor(() => expect(confirmation()).not.toBeInTheDocument());
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(source()).toHaveValue(edited);
    },
  );

  it.each(Object.entries(exits))(
    "leaves by %s after Discard",
    async (exit, leave) => {
      render(<Harness />);
      edit();

      await leave();
      await userEvent.click(
        await screen.findByRole("button", { name: "journal.discardEntryEdit" }),
      );

      if (exit === "Open source") {
        expect(mocks.fileNavigate).toHaveBeenCalledTimes(1);
      } else {
        await waitFor(() =>
          expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
        );
      }
    },
  );

  it.each(Object.entries(exits))(
    "leaves by %s at once without an edit",
    async (exit, leave) => {
      render(<Harness />);

      await leave();

      expect(confirmation()).not.toBeInTheDocument();
      if (exit === "Open source") {
        expect(mocks.fileNavigate).toHaveBeenCalledTimes(1);
      } else {
        await waitFor(() =>
          expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
        );
      }
    },
  );

  it("returns focus to the opener after Discard", async () => {
    render(<Harness />);
    edit();

    await userEvent.keyboard("{Escape}");
    await userEvent.click(
      await screen.findByRole("button", { name: "journal.discardEntryEdit" }),
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "reopen" })).toHaveFocus(),
    );
  });
});

describe("EntryContextDialog save after the entry changed elsewhere (w3-routine/642)", () => {
  beforeEach(() => {
    mocks.canWrite = true;
    mocks.language = null;
    mocks.mutationCallCount = 0;
    mocks.contextData = {
      entry: { meta: { filename: "main.bean", lineno: 42 } },
      slice: '2024-01-01 * "Payee" "Narration"\n  Assets:Cash  -10 USD\n',
      sha256sum: "abc123",
      balances_before: null,
      balances_after: null,
    };
    mocks.updateMutation.mockReset().mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [
          {
            message: "Ledger resource not found",
            extensions: { code: "NOT_FOUND" },
          },
        ],
      }),
    );
    vi.mocked(toast.error).mockClear();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it("says the entry changed, keeps the draft, and offers Copy and Reload", async () => {
    const onOpenChange = vi.fn();
    const onSuccess = vi.fn();
    render(
      <EntryContextDialog
        open
        onOpenChange={onOpenChange}
        entry={entry}
        ledgerId="open_ledger/example"
        onSuccess={onSuccess}
      />,
    );
    const source = screen.getByLabelText("entry-source");
    const draft = `${(source as HTMLTextAreaElement).value}; my edit`;
    fireEvent.change(source, { target: { value: draft } });

    await userEvent.click(screen.getByRole("button", { name: "common.save" }));

    expect(
      await screen.findByText("journal.entryChangedElsewhere"),
    ).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.getByLabelText("entry-source")).toHaveValue(draft);

    await userEvent.click(
      screen.getByRole("button", { name: "journal.copyMyEdit" }),
    );
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(draft);

    await userEvent.click(
      screen.getByRole("button", { name: "journal.reloadEntries" }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSuccess).toHaveBeenCalled();
  });

  it("says when Copy my edit fails, keeping the draft for a retry (w4/307)", async () => {
    vi.mocked(toast.success).mockClear();
    const onOpenChange = vi.fn();
    const onSuccess = vi.fn();
    const writeText = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"))
      .mockResolvedValueOnce(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(
      <EntryContextDialog
        open
        onOpenChange={onOpenChange}
        entry={entry}
        ledgerId="open_ledger/example"
        onSuccess={onSuccess}
      />,
    );
    const source = screen.getByLabelText("entry-source");
    const draft = `${(source as HTMLTextAreaElement).value}; my edit`;
    fireEvent.change(source, { target: { value: draft } });
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));
    await screen.findByText("journal.entryChangedElsewhere");
    const saves = mocks.updateMutation.mock.calls.length;

    const copy = screen.getByRole("button", { name: "journal.copyMyEdit" });
    await userEvent.click(copy);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("common.copyFailed"),
    );
    expect(toast.success).not.toHaveBeenCalledWith("common.copied");
    expect(writeText).toHaveBeenLastCalledWith(draft);
    expect(screen.getByLabelText("entry-source")).toHaveValue(draft);
    expect(copy).toHaveFocus();
    expect(onOpenChange).not.toHaveBeenCalled();

    await userEvent.click(copy);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("common.copied"),
    );
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenLastCalledWith(draft);
    expect(mocks.updateMutation.mock.calls.length).toBe(saves);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});

/**
 * The ledger refuses Entry Context text that is not exactly one dated entry,
 * or that adds a control character, with English naming API fields and
 * calls; the dialog showed "information provided is invalid" (w2/112).
 */
describe("EntryContextDialog single-entry refusals (w2/112)", () => {
  beforeEach(() => {
    mocks.canWrite = true;
    mocks.language = "en";
    mocks.mutationCallCount = 0;
    mocks.contextData = {
      entry: { meta: { filename: "main.bean", lineno: 42 } },
      slice: '2024-01-01 * "Payee" "Narration"\n  Assets:Cash  -10 USD\n',
      sha256sum: "abc123",
      balances_before: null,
      balances_after: null,
    };
    vi.mocked(toast.error).mockClear();
  });

  it.each([
    [
      "newContent holds 2 entries; edit them one at a time or use updateLedgerFiles",
      "This editor changes one entry at a time. Remove the extra entry, or edit the file instead.",
    ],
    [
      "newContent is empty; delete the entry instead of saving it blank",
      "To remove this entry, use Delete.",
    ],
    [
      "newContent holds no entry; remove the entry with deleteEntrySource instead",
      "To remove this entry, use Delete.",
    ],
    [
      "newContent must be one dated directive: Assets:Cash  -23.50 USD",
      "Indent each posting under its date line.",
    ],
    [
      "newContent contains the control character U+001B, which the ledger cannot store as text",
      "This edit adds an invisible control character (U+001B). Remove it and save again.",
    ],
    [
      '`option` configures the ledger and is not an entry; change it with updateLedgerFiles: option "title" "x"',
      "“option” lines configure the ledger and belong in the file, not in an entry.",
    ],
  ])("explains %s and keeps the draft", async (message, explanation) => {
    mocks.updateMutation.mockReset().mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [{ message, extensions: { code: "BAD_USER_INPUT" } }],
      }),
    );
    render(
      <EntryContextDialog
        open
        onOpenChange={vi.fn()}
        entry={entry}
        ledgerId="open_ledger/example"
      />,
    );
    const source = screen.getByLabelText("entry-source");
    const draft = `${(source as HTMLTextAreaElement).value}; my edit`;
    fireEvent.change(source, { target: { value: draft } });

    await userEvent.click(
      screen.getByRole("button", { name: en["common.save"] }),
    );

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(explanation));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("entry-source")).toHaveValue(draft);
  });
});
