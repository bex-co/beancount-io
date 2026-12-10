import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { ImportPreviewTable } from "../import-preview-table";
import { parseCSVContent } from "../../../../hooks/use-csv-parser";

/**
 * A bank export with its account line above the header previews the bank's
 * amounts, never its running balance, lists no header or preamble as a row,
 * and says how many lines above the header it skipped (w5/1530).
 */
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}(${JSON.stringify(params)})` : key,
    i18n: { language: "en-US" },
  }),
}));

const preview = (lines: string[]) =>
  render(
    <ImportPreviewTable result={parseCSVContent(lines.join("\n"), "mdy")} />,
  );

const bodyRows = () =>
  within(screen.getAllByRole("rowgroup")[1]).getAllByRole("row");

describe("lines above the header in Preview", () => {
  it("shows the bank's amounts and says one line was skipped", () => {
    preview([
      "Account: Checking ****1234",
      "",
      "Date,Description,Amount,Balance",
      "2026-08-01,Coffee,-4.50,995.50",
      "2026-08-02,Salary,1234.56,2230.06",
    ]);

    expect(
      screen.getByText('importer.preview.skippedLines({"count":1})'),
    ).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(2);
    const table = screen.getByRole("table");
    expect(within(table).getByText("-4.50")).toBeInTheDocument();
    expect(within(table).getByText("1234.56")).toBeInTheDocument();
    expect(within(table).queryByText("995.50")).toBeNull();
    expect(within(table).queryByText("2230.06")).toBeNull();
    expect(within(table).queryByText(/Account: Checking/)).toBeNull();
    expect(
      screen.getByText('importer.preview.validCount({"count":2})'),
    ).toBeInTheDocument();
  });

  it("counts three preamble lines, not the blank one", () => {
    preview([
      "Statement for Checking",
      "Account,****1234",
      "Period,2026-08-01 to 2026-08-31",
      "",
      "Date,Payee,Description,Amount",
      "2026-08-01,Acme,Coffee,-4.50",
      "2026-08-02,Employer,Salary,1234.56",
    ]);

    expect(
      screen.getByText('importer.preview.skippedLines({"count":3})'),
    ).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(2);
    // Neither the preamble nor the header is listed as a row with errors.
    expect(
      screen.queryByText(/importer\.preview\.errorsCount\(\{"count":[1-9]/),
    ).toBeNull();
  });

  it("says nothing when the header is the first line", () => {
    preview(["Date,Payee,Description,Amount", "2026-08-01,Acme,Coffee,-4.50"]);

    expect(screen.queryByText(/importer\.preview\.skippedLines/)).toBeNull();
  });
});
