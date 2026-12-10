import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import type { CSVParseResult } from "../../../../types";
import { ImportPreviewTable } from "../../preview/import-preview-table";
import { UploadStep } from "../index";

/**
 * A 20,000-row bank CSV crashed the tab at Preview, and nothing limited the
 * rows a file may hold (w5/1532). A year of rows reaches a paged Preview; a
 * longer file is refused once read, naming the limit, and never offered to
 * AI parsing. Real bytes run through the real reader and parser; only the
 * server's AI parser is stubbed.
 */
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");

const parseLLMFile = vi.fn();

vi.mock("../../../../hooks/use-llm-parser", () => ({
  useLLMParser: () => ({ parseFile: parseLLMFile }),
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@tanstack/react-router", async () => {
  const { routerMock } = await import("@/test/mocks/router");
  return routerMock;
});

function statement(rows: number): File {
  const lines = ["Date,Payee,Description,Amount"];
  for (let i = 0; i < rows; i++) {
    lines.push(`2026-01-01,Payee ${i},Item ${i},-${i % 100}.00`);
  }
  return new File([lines.join("\n")], "qa-statement.csv", {
    type: "text/csv",
  });
}

async function renderUpload(onParseComplete = vi.fn()) {
  const localization = createLocalization();
  await localization.changeLanguage("en");
  const view = render(
    <LocalizationProvider localization={localization}>
      <UploadStep onParseComplete={onParseComplete} />
    </LocalizationProvider>,
  );
  const upload = (file: File) => {
    const input =
      view.container.querySelector<HTMLInputElement>("input[type=file]");
    if (!input) throw new Error("file input missing");
    fireEvent.change(input, { target: { files: [file] } });
  };
  return { ...view, localization, upload, onParseComplete };
}

describe("UploadStep row limit (w5/1532)", () => {
  beforeEach(() => {
    parseLLMFile.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => vi.restoreAllMocks());

  it("names the limit before a file is chosen", async () => {
    await renderUpload();
    expect(
      screen.getByText("CSV files can have up to 20,000 rows"),
    ).toBeInTheDocument();
  });

  it("refuses a longer CSV at once, naming the limit, with no AI offer", async () => {
    const { upload, onParseComplete } = await renderUpload();

    upload(statement(20_001));

    const refusal = await screen.findByRole("alert", undefined, {
      timeout: 10_000,
    });
    expect(refusal).toHaveTextContent("This file has too many rows");
    expect(refusal).toHaveTextContent(
      "Smart Import reads up to 20,000 rows from one CSV.",
    );
    expect(
      screen.queryByRole("button", { name: /AI/ }),
    ).not.toBeInTheDocument();
    expect(parseLLMFile).not.toHaveBeenCalled();
    expect(onParseComplete).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Upload Different File" }),
    ).toBeInTheDocument();
  });

  it("previews a year of 20,000 rows, every one counted", async () => {
    const { upload, onParseComplete, localization } = await renderUpload();

    upload(statement(20_000));

    await waitFor(() => expect(onParseComplete).toHaveBeenCalledTimes(1), {
      timeout: 10_000,
    });
    const result = onParseComplete.mock.calls[0][0] as CSVParseResult;
    expect(result.validCount).toBe(20_000);

    render(
      <LocalizationProvider localization={localization}>
        <ImportPreviewTable result={result} onResultChange={vi.fn()} />
      </LocalizationProvider>,
    );
    expect(screen.getByText("20,000 Valid")).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /^Delete row \d+$/ }),
    ).toHaveLength(100);
  });
});
