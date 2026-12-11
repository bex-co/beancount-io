import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  GetLedgerEntriesCountPerTypeDocument,
  GetLedgerSizeDocument,
} from "@/graphql/definitions.ts";

const MB = 1024 * 1024;

const mockUseQuery = vi.fn();
const mockCountQuery = vi.fn();
const mockSizeQuery = vi.fn();
const mockIsOwner = vi.fn(() => true);
const mockHidesBilling = vi.fn(() => false);
const mockLimits = {
  current: { maxDirectives: 5000 } as {
    maxDirectives: number;
  } | null,
};

vi.mock("@apollo/client/react", () => ({
  useQuery: (...args: unknown[]) => mockUseQuery(...args),
}));

vi.mock("@tanstack/react-router", async () => {
  const { routerMock } = await import("@/test/mocks/router");
  return routerMock;
});

vi.mock("@/common/hooks/use-user-limits.ts", () => ({
  useUserLimits: () => ({ limits: mockLimits.current, tier: "FREE" }),
}));

vi.mock("@/common/hooks/use-hides-billing", () => ({
  useHidesBilling: () => mockHidesBilling(),
}));

vi.mock("@/common/hooks/use-is-ledger-owner.ts", () => ({
  useIsLedgerOwner: () => mockIsOwner(),
}));
vi.mock("@/common/hooks/use-store-upgrade-key", () => ({
  useUpgradeChannel: () => ({ storeUpgradeKey: null, sellsHere: true }),
}));
vi.mock("@/common/analytics", () => ({
  track: vi.fn(),
}));

import { DirectiveUsageIndicator } from "../directive-usage-indicator";
import { TEST_LOCATION_HREF } from "@/test/mocks/router";

const counted = [
  { type: "Transaction", number: 2000 },
  { type: "Balance", number: 51 },
];

/** A size reading: the open ledger's bytes and its owner's limit in KB. */
const sized = (bytes: number | null, maxRepoSizeKb: number | null) => ({
  data: { getLedgerSize: { bytes, maxRepoSizeKb } },
  loading: false,
});

describe("DirectiveUsageIndicator", () => {
  beforeEach(() => {
    mockUseQuery.mockReset();
    mockCountQuery.mockReset();
    mockSizeQuery.mockReset();
    mockUseQuery.mockImplementation((document: unknown, options: unknown) =>
      document === GetLedgerSizeDocument
        ? mockSizeQuery(options)
        : mockCountQuery(options),
    );
    // Until a test reads them, the count is skipped and the size loading.
    mockCountQuery.mockReturnValue({ data: undefined, loading: false });
    mockSizeQuery.mockReturnValue({ data: undefined, loading: true });
    mockIsOwner.mockReturnValue(true);
    mockHidesBilling.mockReturnValue(false);
    mockLimits.current = { maxDirectives: 5000 };
  });

  it("owns the count and size queries for the open ledger", () => {
    mockCountQuery.mockReturnValue({ data: undefined, loading: true });

    render(<DirectiveUsageIndicator ledgerId="owner/ledger" />);

    expect(mockUseQuery).toHaveBeenCalledWith(
      GetLedgerEntriesCountPerTypeDocument,
      { variables: { ledgerId: "owner/ledger" }, skip: false },
    );
    expect(mockUseQuery).toHaveBeenCalledWith(GetLedgerSizeDocument, {
      variables: { ledgerId: "owner/ledger" },
      skip: false,
    });
  });

  it("renders nothing while the count loads rather than a false 0 / max", () => {
    mockCountQuery.mockReturnValue({ data: undefined, loading: true });

    const { container } = render(
      <DirectiveUsageIndicator ledgerId="owner/ledger" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when the count is unavailable", () => {
    mockCountQuery.mockReturnValue({
      data: undefined,
      loading: false,
      error: new Error("count failed"),
    });

    const { container } = render(
      <DirectiveUsageIndicator ledgerId="owner/ledger" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("shows the real count against the limit once it arrives", () => {
    mockCountQuery.mockReturnValue({
      data: { getLedgerEntriesCountPerType: counted },
      loading: false,
    });

    render(<DirectiveUsageIndicator ledgerId="owner/ledger" />);

    expect(screen.getByText("2,051 / 5,000")).toBeInTheDocument();
    expect(screen.queryByText(/^0 \//)).not.toBeInTheDocument();
  });

  it("renders nothing for unlimited tiers even with a count", () => {
    mockLimits.current = { maxDirectives: -1 };
    mockCountQuery.mockReturnValue({
      data: { getLedgerEntriesCountPerType: counted },
      loading: false,
    });

    const { container } = render(
      <DirectiveUsageIndicator ledgerId="owner/ledger" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("opens Premium yearly on Billing near the cap, with the way back", () => {
    mockCountQuery.mockReturnValue({
      data: {
        getLedgerEntriesCountPerType: [{ type: "Transaction", number: 4600 }],
      },
      loading: false,
    });

    render(<DirectiveUsageIndicator ledgerId="owner/ledger" />);

    expect(
      screen.getByRole("link", { name: "Upgrade to Pro" }),
    ).toHaveAttribute(
      "href",
      `/settings/billing?plan=premium&billing=yearly&from=directive_usage&return=${encodeURIComponent(TEST_LOCATION_HREF)}`,
    );
  });

  it("shows a collaborator no entry count: its limit is the reader's own plan", () => {
    mockIsOwner.mockReturnValue(false);
    mockCountQuery.mockReturnValue({
      data: {
        getLedgerEntriesCountPerType: [{ type: "Transaction", number: 5000 }],
      },
      loading: false,
    });

    const { container } = render(
      <DirectiveUsageIndicator ledgerId="owner/ledger" />,
    );

    expect(mockCountQuery).toHaveBeenCalledWith({
      variables: { ledgerId: "owner/ledger" },
      skip: true,
    });
    expect(container).toBeEmptyDOMElement();
  });

  describe("the ledger's size", () => {
    it("shows the size against the owner's limit on a paid plan too", () => {
      mockLimits.current = { maxDirectives: -1 };
      mockSizeQuery.mockReturnValue(sized(12.34 * MB, 1_048_576));

      render(<DirectiveUsageIndicator ledgerId="owner/ledger" />);

      expect(screen.getByText("Ledger size")).toBeInTheDocument();
      expect(screen.getByText("12.3 MB of 1 GB")).toBeInTheDocument();
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
    });

    it("sits under the entry count on a free plan", () => {
      mockCountQuery.mockReturnValue({
        data: { getLedgerEntriesCountPerType: counted },
        loading: false,
      });
      mockSizeQuery.mockReturnValue(sized(512 * 1024, 102_400));

      render(<DirectiveUsageIndicator ledgerId="owner/ledger" />);

      expect(screen.getByText("2,051 / 5,000")).toBeInTheDocument();
      expect(screen.getByText("512 kB of 100 MB")).toBeInTheDocument();
    });

    it("never reads as full while under the limit, nor under it once over", () => {
      mockLimits.current = { maxDirectives: -1 };
      mockSizeQuery.mockReturnValue(sized(100 * MB - 30 * 1024, 102_400));
      const { unmount } = render(
        <DirectiveUsageIndicator ledgerId="owner/ledger" />,
      );
      expect(screen.getByText("99.9 MB of 100 MB")).toBeInTheDocument();
      unmount();

      mockSizeQuery.mockReturnValue(sized(100 * MB + 40 * 1024, 102_400));
      render(<DirectiveUsageIndicator ledgerId="owner/ledger" />);
      expect(screen.getByText("100.1 MB of 100 MB")).toBeInTheDocument();
    });

    it.each([
      [
        "the read fails",
        { data: undefined, loading: false, error: new Error("size failed") },
      ],
      ["the server cannot tell the size", sized(null, 102_400)],
      ["the server cannot tell the limit", sized(12 * MB, null)],
      ["the owner's plan has no limit", sized(12 * MB, -1)],
    ])("hides the size line alone when %s", (_case, reading) => {
      mockCountQuery.mockReturnValue({
        data: { getLedgerEntriesCountPerType: counted },
        loading: false,
      });
      mockSizeQuery.mockReturnValue(reading);

      render(<DirectiveUsageIndicator ledgerId="owner/ledger" />);

      expect(screen.getByText("2,051 / 5,000")).toBeInTheDocument();
      expect(screen.queryByText("Ledger size")).not.toBeInTheDocument();
    });

    it("offers the owner more space near the limit, with the way back", () => {
      mockLimits.current = { maxDirectives: -1 };
      mockSizeQuery.mockReturnValue(sized(95 * MB, 102_400));

      render(<DirectiveUsageIndicator ledgerId="owner/ledger" />);

      expect(
        screen.getByText("Approaching this ledger's size limit"),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Upgrade for more space" }),
      ).toHaveAttribute(
        "href",
        `/settings/billing?plan=premium&billing=yearly&from=ledger_size&return=${encodeURIComponent(TEST_LOCATION_HREF)}`,
      );
    });

    it("tells the owner at the limit that deleting frees space", () => {
      mockLimits.current = { maxDirectives: -1 };
      mockSizeQuery.mockReturnValue(sized(101 * MB, 102_400));

      render(<DirectiveUsageIndicator ledgerId="owner/ledger" />);

      expect(
        screen.getByText(
          "This ledger is at its size limit. Deleting files or entries frees space.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Upgrade for more space" }),
      ).toBeInTheDocument();
    });

    it("offers no purchase where billing is hidden", () => {
      mockHidesBilling.mockReturnValue(true);
      mockLimits.current = { maxDirectives: -1 };
      mockSizeQuery.mockReturnValue(sized(101 * MB, 102_400));

      render(<DirectiveUsageIndicator ledgerId="owner/ledger" />);

      expect(
        screen.getByText(
          "This ledger is at its size limit. Deleting files or entries frees space.",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
    });

    it("offers a collaborator no purchase: only the owner can raise the limit", () => {
      mockIsOwner.mockReturnValue(false);
      mockSizeQuery.mockReturnValue(sized(100 * MB, 102_400));

      render(<DirectiveUsageIndicator ledgerId="owner/ledger" />);

      expect(screen.getByText("100 MB of 100 MB")).toBeInTheDocument();
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      expect(
        screen.getByText(
          "This ledger is near its owner's size limit (100 MB). Deleting files or entries frees space; only the owner can raise the limit.",
        ),
      ).toBeInTheDocument();
    });
  });
});
