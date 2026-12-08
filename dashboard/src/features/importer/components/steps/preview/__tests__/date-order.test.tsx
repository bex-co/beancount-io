import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ImportPreviewTable } from "../import-preview-table";
import { parseCSVContent } from "../../../../hooks/use-csv-parser";
import type { CSVParseResult } from "../../../../types";

/**
 * A file whose dates never have a day over 12 cannot say which comes first.
 * The Preview names the order it used with one of the file's dates written
 * out, and switching it changes the dates shown (w5/1481).
 */
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}(${JSON.stringify(params)})` : key,
    i18n: { language: "en-US" },
  }),
}));

const AMBIGUOUS = [
  "Date,Payee,Description,Amount",
  "03/04/2026,qa Shop,Lunch,-12.50",
  "2026-05-06,qa Cafe,Tea,-2.00",
].join("\n");

describe("the assumed date order in Preview", () => {
  it("names the order, and switching it changes the dates shown", async () => {
    const user = userEvent.setup();
    const onResultChange = vi.fn();
    const { rerender } = render(
      <ImportPreviewTable
        result={parseCSVContent(AMBIGUOUS, "mdy")}
        onResultChange={onResultChange}
      />,
    );

    expect(
      screen.getByText(
        'importer.preview.dateOrder.monthFirst({"example":"03/04/2026","date":"March 4, 2026"})',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("3/4/2026")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "importer.preview.dateOrder.readDayFirst",
      }),
    );

    const next = onResultChange.mock.calls.at(-1)?.[0] as CSVParseResult;
    expect(next.rows.map((row) => row.date)).toEqual([
      "2026-04-03",
      "2026-05-06",
    ]);
    expect(next.assumedDateOrder).toEqual({
      order: "dmy",
      example: "03/04/2026",
    });
    expect(next.validCount).toBe(2);

    rerender(
      <ImportPreviewTable result={next} onResultChange={onResultChange} />,
    );
    expect(
      screen.getByText(
        'importer.preview.dateOrder.dayFirst({"example":"03/04/2026","date":"April 3, 2026"})',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("4/3/2026")).toBeInTheDocument();
    // A date the order never decided is left alone.
    expect(screen.getByText("5/6/2026")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "importer.preview.dateOrder.readMonthFirst",
      }),
    ).toBeInTheDocument();
  });

  it("keeps the notice after another edit to the rows", async () => {
    const user = userEvent.setup();
    const onResultChange = vi.fn();
    render(
      <ImportPreviewTable
        result={parseCSVContent(AMBIGUOUS, "mdy")}
        onResultChange={onResultChange}
      />,
    );

    await user.click(
      screen.getAllByRole("button", {
        name: /importer\.preview\.deleteRow/,
      })[1],
    );

    const next = onResultChange.mock.calls.at(-1)?.[0] as CSVParseResult;
    expect(next.rows).toHaveLength(1);
    expect(next.assumedDateOrder).toEqual({
      order: "mdy",
      example: "03/04/2026",
    });
  });

  it("shows no notice when a date decides the order", () => {
    render(
      <ImportPreviewTable
        result={parseCSVContent(
          "Date,Payee,Description,Amount\n08/25/2026,qa,Lunch,-1\n",
          "dmy",
        )}
        onResultChange={vi.fn()}
      />,
    );

    expect(screen.queryByText(/importer\.preview\.dateOrder/)).toBeNull();
    expect(screen.getByText("8/25/2026")).toBeInTheDocument();
  });

  it("refuses each date of a mixed column, naming the two that disagree", async () => {
    render(
      <ImportPreviewTable
        result={parseCSVContent(
          [
            "Date,Payee,Description,Amount",
            "25/08/2026,qa Shop,Lunch,-12.50",
            "08/25/2026,qa Employer,Salary,2000.00",
          ].join("\n"),
          "mdy",
        )}
        onResultChange={vi.fn()}
      />,
    );

    const refusals = await screen.findAllByText(
      /importer\.validation\.dateMixedOrder\(\{"dayFirst":"25\/08\/2026","monthFirst":"08\/25\/2026"\}\)/,
    );
    expect(refusals.length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("25/08/2026")).toBeInTheDocument();
    expect(screen.getByText("08/25/2026")).toBeInTheDocument();
  });
});
