import { useContext } from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LimitRefusalReaderContext } from "@/common/lib/errors/limit-refusal-reader";

const mockIsOwner = vi.fn(() => true);
const mockHidesBilling = vi.fn(() => false);

vi.mock("@/common/hooks/use-is-ledger-owner", () => ({
  useIsLedgerOwner: () => mockIsOwner(),
}));
vi.mock("@/common/hooks/use-hides-billing", () => ({
  useHidesBilling: () => mockHidesBilling(),
}));

import { LimitRefusalReaderProvider } from "../limit-refusal-reader-provider";

function Reader() {
  return <span>{useContext(LimitRefusalReaderContext)}</span>;
}

describe("LimitRefusalReaderProvider", () => {
  beforeEach(() => {
    mockIsOwner.mockReturnValue(true);
    mockHidesBilling.mockReturnValue(false);
  });

  it.each([
    [true, false, "owner"],
    [true, true, "ownerWithoutBilling"],
    [false, false, "other"],
    [false, true, "other"],
  ])(
    "owner %s, billing hidden %s: refusals read as %s",
    (isOwner, hidesBilling, reader) => {
      mockIsOwner.mockReturnValue(isOwner);
      mockHidesBilling.mockReturnValue(hidesBilling);

      render(
        <LimitRefusalReaderProvider>
          <Reader />
        </LimitRefusalReaderProvider>,
      );

      expect(screen.getByText(reader)).toBeInTheDocument();
    },
  );
});
