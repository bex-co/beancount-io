import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IntervalSelect } from "../interval-select";
import type { ChartInterval } from "@/common/types/chart";
import {
  LedgerProviderContext,
  type LedgerProviderContextType,
} from "@/common/providers/ledger-provider/context";

describe("IntervalSelect", () => {
  const mockOnValueChange = vi.fn();

  const defaultProps = {
    value: "monthly" as ChartInterval,
    onValueChange: mockOnValueChange,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should render with monthly value", () => {
    render(<IntervalSelect {...defaultProps} value="monthly" />);

    const trigger = screen.getByRole("combobox");
    expect(trigger).toBeInTheDocument();
    expect(screen.getByText("Monthly")).toBeInTheDocument();
  });

  it("should render with yearly value", () => {
    render(<IntervalSelect {...defaultProps} value="yearly" />);

    expect(screen.getByText("Yearly")).toBeInTheDocument();
  });

  it("should render with quarterly value", () => {
    render(<IntervalSelect {...defaultProps} value="quarterly" />);

    expect(screen.getByText("Quarterly")).toBeInTheDocument();
  });

  it("should render with weekly value", () => {
    render(<IntervalSelect {...defaultProps} value="weekly" />);

    expect(screen.getByText("Weekly")).toBeInTheDocument();
  });

  it("should render with daily value", () => {
    render(<IntervalSelect {...defaultProps} value="daily" />);

    expect(screen.getByText("Daily")).toBeInTheDocument();
  });

  it("should have correct default className", () => {
    render(<IntervalSelect {...defaultProps} />);

    const trigger = screen.getByRole("combobox");
    expect(trigger).toHaveClass("w-fit");
  });

  it("should allow overriding the default className", () => {
    render(<IntervalSelect {...defaultProps} className="w-40" />);

    const trigger = screen.getByRole("combobox");
    expect(trigger).toHaveClass("w-40");
  });

  it("should render with sm size by default", () => {
    render(<IntervalSelect {...defaultProps} />);

    const trigger = screen.getByRole("combobox");
    expect(trigger).toHaveAttribute("data-size", "sm");
  });

  it("should render with default size when specified", () => {
    render(<IntervalSelect {...defaultProps} size="default" />);

    const trigger = screen.getByRole("combobox");
    expect(trigger).toHaveAttribute("data-size", "default");
  });

  it("should render with correct data-slot attribute", () => {
    render(<IntervalSelect {...defaultProps} />);

    const trigger = screen.getByRole("combobox");
    expect(trigger).toHaveAttribute("data-slot", "select-trigger");
  });

  it("should support custom placeholder", () => {
    // When placeholder is provided but value is set, it shows value
    render(
      <IntervalSelect {...defaultProps} placeholder="Custom placeholder" />,
    );

    // The trigger should be rendered
    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });

  it("should render as combobox role", () => {
    render(<IntervalSelect {...defaultProps} />);

    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });
});

/**
 * The fiscal groupings exist only where the hosted reports accept them: a
 * ledger whose `fiscal-year-end` is not 12-31, with fiscal quarters only for
 * a year that starts on the first of a month (Fava 1.31's
 * `available_intervals`, w31-routine/223).
 */
describe("IntervalSelect fiscal intervals", () => {
  const withFiscalYearEnd = (
    fiscalYearEnd: { month: number; day: number } | undefined,
    value: ChartInterval = "monthly",
  ) =>
    render(
      <LedgerProviderContext.Provider
        value={
          {
            ledgerData: { favaOptions: { fiscalYearEnd } },
          } as unknown as LedgerProviderContextType
        }
      >
        <IntervalSelect value={value} onValueChange={vi.fn()} />
      </LedgerProviderContext.Provider>,
    );

  const offered = async () => {
    screen.getByRole("combobox").focus();
    await userEvent.keyboard("{Enter}");
    return within(document.body)
      .getAllByRole("option")
      .map((option) => option.textContent);
  };

  it("offers both after a March 31 year end, in Fava's order", async () => {
    withFiscalYearEnd({ month: 3, day: 31 });
    expect(await offered()).toEqual([
      "Yearly",
      "Per fiscal year",
      "Quarterly",
      "Per fiscal quarter",
      "Monthly",
      "Weekly",
      "Daily",
    ]);
  });

  it("offers only the fiscal year when it does not start on a month's first day", async () => {
    withFiscalYearEnd({ month: 4, day: 5 });
    const options = await offered();
    expect(options).toContain("Per fiscal year");
    expect(options).not.toContain("Per fiscal quarter");
  });

  it.each([{ month: 12, day: 31 }, undefined])(
    "offers neither for a calendar year (%o)",
    async (fiscalYearEnd) => {
      withFiscalYearEnd(fiscalYearEnd);
      expect(await offered()).toEqual([
        "Yearly",
        "Quarterly",
        "Monthly",
        "Weekly",
        "Daily",
      ]);
    },
  );

  it("names the selected fiscal grouping", () => {
    withFiscalYearEnd({ month: 6, day: 30 }, "fiscal_quarter");
    expect(screen.getByRole("combobox")).toHaveTextContent(
      "Per fiscal quarter",
    );
  });
});
