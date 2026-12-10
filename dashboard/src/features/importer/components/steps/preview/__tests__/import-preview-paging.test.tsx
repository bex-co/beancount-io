import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ImportPreviewTable } from "../import-preview-table";
import { buildParsedRow } from "../../../../utils/csv-validator";
import type { CSVParseResult, ParsedRow } from "../../../../types";

/**
 * A 20,000-row statement crashed the tab: Preview mounted one editable row
 * per transaction (w5/1532). It mounts one page; the counts, and the rows a
 * later page edits or deletes, still cover the whole file.
 */

function rowsOf(count: number, broken: number[] = []): ParsedRow[] {
  return Array.from({ length: count }, (_, index) =>
    buildParsedRow({
      id: `row-${index + 1}`,
      date: "2026-01-01",
      payee: `Payee ${index + 1}`,
      description: `Item ${index + 1}`,
      amountInput: broken.includes(index + 1) ? "oops" : `-${index + 1}`,
    }),
  );
}

function resultOf(rows: ParsedRow[]): CSVParseResult {
  const errorCount = rows.filter((row) => row.errors?.length).length;
  return {
    rows,
    validCount: rows.length - errorCount,
    errorCount,
    hasErrors: errorCount > 0,
  };
}

/** The workflow's round trip: what Preview reports comes back as its result. */
function Workflow({
  initial,
  onResultChange,
}: {
  initial: CSVParseResult;
  onResultChange: (result: CSVParseResult) => void;
}) {
  const [result, setResult] = useState(initial);
  return (
    <ImportPreviewTable
      result={result}
      onResultChange={(next) => {
        onResultChange(next);
        setResult(next);
      }}
    />
  );
}

const deleteButtons = () =>
  screen.queryAllByRole("button", { name: /^Delete row \d+$/ });

const shownRowNumbers = () =>
  deleteButtons().map((button) =>
    Number(button.getAttribute("aria-label")!.replace("Delete row ", "")),
  );

describe("ImportPreviewTable paging (w5/1532)", () => {
  it("mounts one page of a 5,000-row file and counts every row", () => {
    render(
      <ImportPreviewTable
        result={resultOf(rowsOf(5000))}
        onResultChange={vi.fn()}
      />,
    );

    expect(deleteButtons()).toHaveLength(100);
    expect(shownRowNumbers()[0]).toBe(1);
    expect(screen.getByText("5000 Valid")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 1–100 of 5,000",
    );
  });

  it("updates the counts when a row on a later page is edited or deleted", async () => {
    const user = userEvent.setup();
    const onResultChange = vi.fn();
    render(
      <Workflow
        initial={resultOf(rowsOf(250))}
        onResultChange={onResultChange}
      />,
    );

    const pages = screen.getByRole("navigation", { name: "pagination" });
    await user.click(within(pages).getByRole("button", { name: "3" }));
    expect(shownRowNumbers()).toEqual(
      Array.from({ length: 50 }, (_, i) => 201 + i),
    );

    await user.click(screen.getByRole("button", { name: "Delete row 230" }));

    let reported = onResultChange.mock.calls.at(-1)![0] as CSVParseResult;
    expect(reported.rows).toHaveLength(249);
    expect(reported.rows.some((row) => row.id === "row-230")).toBe(false);
    expect(reported.validCount).toBe(249);
    expect(screen.getByText("249 Valid")).toBeInTheDocument();
    // The reader stays on the page they deleted from.
    expect(shownRowNumbers()[0]).toBe(201);

    // Row 240 of the file is now the 239th row.
    await user.click(
      screen.getByRole("button", {
        name: "Edit Amount, row 239. Current value: -240",
      }),
    );
    const amount = screen.getByRole("textbox", { name: "Amount, row 239" });
    await user.clear(amount);
    await user.type(amount, "oops{Enter}");

    await waitFor(() => {
      reported = onResultChange.mock.calls.at(-1)![0] as CSVParseResult;
      expect(reported.errorCount).toBe(1);
    });
    expect(reported.validCount).toBe(248);
    expect(reported.hasErrors).toBe(true);
    expect(screen.getByText("248 Valid")).toBeInTheDocument();
    // The shared test catalog reads the base key, so English shows "Errors".
    expect(screen.getByText(/^1 Errors?$/)).toBeInTheDocument();
    expect(shownRowNumbers()[0]).toBe(201);
  });

  it("lists a long file's rows with errors first, under their own numbers", () => {
    render(
      <ImportPreviewTable
        result={resultOf(rowsOf(250, [180, 240]))}
        onResultChange={vi.fn()}
      />,
    );

    expect(
      screen.getByText("Rows with errors are listed first."),
    ).toBeVisible();
    expect(shownRowNumbers().slice(0, 4)).toEqual([180, 240, 1, 2]);
    expect(deleteButtons()).toHaveLength(100);
    expect(screen.getByText("2 Errors")).toBeInTheDocument();
  });

  it("keeps a short file in its own order, without page controls", () => {
    render(
      <ImportPreviewTable
        result={resultOf(rowsOf(20, [7]))}
        onResultChange={vi.fn()}
      />,
    );

    expect(shownRowNumbers()).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Rows with errors are listed first."),
    ).not.toBeInTheDocument();
  });
});
