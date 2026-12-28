import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DeleteAccountDialog } from "../delete-account-dialog";
import type { AccountDirective } from "../types";

/**
 * The open and close directives are shown in the Files editor's Beancount
 * themes: Monaco's stock `light` drew their dates red and left currencies
 * black (w5/1296).
 */

const state = vi.hoisted(() => ({ dark: false }));

vi.mock("@apollo/client/react", () => ({
  useQuery: (
    _document: unknown,
    { variables }: { variables: { entryHash: string } },
  ) => ({
    data: {
      getLedgerEntryContext: {
        sha256sum: `sum-${variables.entryHash}`,
        slice:
          variables.entryHash === "open-hash"
            ? "2023-01-01 open Assets:Checking EUR"
            : "2024-06-30 close Assets:Checking",
        entry: { meta: { filename: "main.bean", lineno: 3 } },
      },
    },
    loading: false,
    error: undefined,
    refetch: vi.fn(),
  }),
  useMutation: () => [vi.fn(), { loading: false }],
}));

vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => state.dark,
}));

vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: ({
    ariaLabel,
    value,
    theme,
    options,
  }: {
    ariaLabel: string;
    value: string;
    theme?: string;
    options?: { wordBreak?: string };
  }) => (
    <textarea
      aria-label={ariaLabel}
      data-theme={theme}
      data-word-break={options?.wordBreak}
      value={value}
      readOnly
    />
  ),
}));

vi.mock("@/common/lib/editor/monaco-beancount-language-vscode", () => ({
  registerBeancountLanguage: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const closedAccount: AccountDirective = {
  account: "Assets:Checking",
  openedAt: "2023-01-01",
  closedAt: "2024-06-30",
  entryCount: 0,
  referenceCount: 0,
  entryHash: "open-hash",
  closeEntryHash: "close-hash",
};

describe("DeleteAccountDialog editor theme (w5/1296)", () => {
  beforeEach(() => {
    state.dark = false;
  });

  it.each([
    [false, "beancount-light"],
    [true, "beancount-dark"],
  ])(
    "shows both directives in the Beancount theme (dark: %s)",
    (dark, theme) => {
      state.dark = dark;
      render(
        <DeleteAccountDialog
          open
          onOpenChange={vi.fn()}
          account={closedAccount}
          ledgerId="ledger-1"
          onSuccess={vi.fn()}
        />,
      );
      const open = screen.getByLabelText("Source of the open directive");
      const close = screen.getByLabelText("Source of the close directive");
      expect(open).toHaveValue("2023-01-01 open Assets:Checking EUR");
      expect(close).toHaveValue("2024-06-30 close Assets:Checking");
      expect(open).toHaveAttribute("data-theme", theme);
      expect(close).toHaveAttribute("data-theme", theme);
      // A Chinese account name stays on one line (w23-routine/580).
      expect(open).toHaveAttribute("data-word-break", "keepAll");
      expect(close).toHaveAttribute("data-word-break", "keepAll");
    },
  );
});
