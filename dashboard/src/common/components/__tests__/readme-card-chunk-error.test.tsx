import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { base64Encode } from "@/common/lib/utils/encode";
import { renderWithLedgerNavigation as render } from "@/test/render-ledger-navigation";

/**
 * The README's Markdown renderer loads on demand (w1/m51). When its chunk
 * cannot load — a deploy replaced it, or the network dropped — the card says
 * so and offers the reload that fetches the current build, instead of an
 * empty card or a broken page.
 */

const mockUseQuery = vi.fn();

vi.mock("@apollo/client/react", () => ({
  useQuery: (...args: unknown[]) => mockUseQuery(...args),
}));

vi.mock("@/common/components/markdown-renderer", () => {
  throw new TypeError(
    "Failed to fetch dynamically imported module: /lgassets/markdown-renderer.js",
  );
});

vi.mock("@/common/components/ledger-permission/write", () => ({
  LedgerWritePermission: () => null,
}));

import { ReadmeCard } from "../readme-card";

describe("ReadmeCard when the Markdown renderer cannot load", () => {
  it("shows the network error with Try Again in place of the notes", async () => {
    mockUseQuery.mockReturnValue({
      data: {
        getLedgerFile: {
          __typename: "LedgerFile",
          content: base64Encode("# Notes\n\nMonthly close."),
        },
      },
      loading: false,
      error: undefined,
    });

    render(<ReadmeCard ledgerId="test-ledger" />);

    expect(
      await screen.findByRole("button", { name: "Try Again" }),
    ).toBeVisible();
    expect(screen.queryByText("Monthly close.")).not.toBeInTheDocument();
  });
});
