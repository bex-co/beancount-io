import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  MAX_IMPORT_ROWS,
  useMultiStageParser,
} from "../use-multi-stage-parser";
import { CsvTooManyRowsError } from "../../utils/decode-csv-bytes";
import type { CSVParseResult, ParsedRow } from "../../types";

const parseCSVFile = vi.fn();
const parseLLMFile = vi.fn();

vi.mock("../use-csv-parser", () => ({
  useCSVParser: () => ({
    parseFile: parseCSVFile,
  }),
}));

vi.mock("../use-llm-parser", () => ({
  useLLMParser: () => ({
    parseFile: parseLLMFile,
  }),
}));

vi.mock("../../utils/file-format-detector", () => ({
  detectFileFormat: (file: File) => {
    if (file.name.endsWith(".csv")) return "csv";
    if (file.name.endsWith(".pdf")) return "pdf";
    return "unknown";
  },
}));

function csvFile(name: string, content = "x"): File {
  return new File([content], name, { type: "text/csv" });
}

describe("useMultiStageParser", () => {
  beforeEach(() => {
    parseCSVFile.mockReset();
    parseLLMFile.mockReset();
  });

  it("does not call LLM when CSV has unsupported-precision and zero valid rows", async () => {
    const repairable: CSVParseResult = {
      rows: [
        {
          id: "1",
          date: "2026-09-01",
          payee: "QA",
          description: "Precision",
          amount: 0,
          amountInput: "0.123456789012345678",
          amountFailureReason: "unsupported-precision",
          errors: ["Amount has unsupported precision"],
        },
      ],
      validCount: 0,
      errorCount: 1,
      hasErrors: true,
      blockLlmFallback: "unsupported-precision",
    };
    parseCSVFile.mockResolvedValue(repairable);

    const { result } = renderHook(() => useMultiStageParser());
    let parsed: CSVParseResult | undefined;
    await act(async () => {
      parsed = await result.current.parseFile(csvFile("amounts.csv"));
    });

    expect(parsed).toEqual(repairable);
    expect(parseLLMFile).not.toHaveBeenCalled();
    expect(result.current.stage).toBe("complete");
  });

  it("offers AI parsing for an unreadable CSV and sends nothing until chosen", async () => {
    parseCSVFile.mockResolvedValue({
      rows: [],
      validCount: 0,
      errorCount: 0,
      hasErrors: false,
    } satisfies CSVParseResult);
    const llmResult: CSVParseResult = {
      rows: [
        {
          id: "llm",
          date: "2026-01-01",
          payee: "AI",
          description: "Parsed",
          amount: 1,
          amountInput: "1",
        },
      ],
      validCount: 1,
      errorCount: 0,
      hasErrors: false,
    };
    parseLLMFile.mockResolvedValue(llmResult);

    const { result } = renderHook(() => useMultiStageParser());
    let parsed: CSVParseResult | null | undefined;
    await act(async () => {
      parsed = await result.current.parseFile(csvFile("empty.csv"));
    });

    expect(parsed).toBeNull();
    expect(result.current.stage).toBe("ai-offer");
    expect(result.current.isLoading).toBe(false);
    expect(parseLLMFile).not.toHaveBeenCalled();

    await act(async () => {
      parsed = await result.current.parseWithAi();
    });

    expect(parseLLMFile).toHaveBeenCalledTimes(1);
    expect(parseLLMFile.mock.calls[0][1]).toBe("csv");
    // Marked as AI-read: leaving those rows asks first (w5/1311).
    expect(parsed).toEqual({ ...llmResult, readByAi: true });
    expect(result.current.stage).toBe("complete");
  });

  it("offers AI parsing when the client parser throws, and reset withdraws it", async () => {
    parseCSVFile.mockRejectedValue(new Error("unterminated quote"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const { result } = renderHook(() => useMultiStageParser());
    await act(async () => {
      await result.current.parseFile(csvFile("broken.csv"));
    });
    expect(result.current.stage).toBe("ai-offer");

    act(() => result.current.reset());
    let parsed: CSVParseResult | null | undefined;
    await act(async () => {
      parsed = await result.current.parseWithAi();
    });

    expect(parsed).toBeNull();
    expect(parseLLMFile).not.toHaveBeenCalled();
    expect(result.current.stage).toBe("idle");
    warn.mockRestore();
  });

  it("returns mixed CSV without LLM when some rows are valid", async () => {
    const mixed: CSVParseResult = {
      rows: [
        {
          id: "1",
          date: "2026-09-01",
          payee: "QA",
          description: "Bad",
          amount: 0,
          amountInput: "9007199254740993",
          amountFailureReason: "unsupported-precision",
          errors: ["Amount has unsupported precision"],
        },
        {
          id: "2",
          date: "2026-09-04",
          payee: "QA Control",
          description: "Ordinary decimal",
          amount: 1.25,
          amountInput: "1.25",
        },
      ],
      validCount: 1,
      errorCount: 1,
      hasErrors: true,
      blockLlmFallback: "unsupported-precision",
    };
    parseCSVFile.mockResolvedValue(mixed);

    const { result } = renderHook(() => useMultiStageParser());
    let parsed: CSVParseResult | undefined;
    await act(async () => {
      parsed = await result.current.parseFile(csvFile("mixed.csv"));
    });

    expect(parsed?.validCount).toBe(1);
    expect(parsed?.rows[1].amount).toBe(1.25);
    expect(parseLLMFile).not.toHaveBeenCalled();
  });

  it("uses LLM for non-CSV formats", async () => {
    parseLLMFile.mockResolvedValue({
      rows: [],
      validCount: 0,
      errorCount: 0,
      hasErrors: false,
    } satisfies CSVParseResult);

    const { result } = renderHook(() => useMultiStageParser());
    await act(async () => {
      await result.current.parseFile(
        new File(["%PDF"], "scan.pdf", { type: "application/pdf" }),
      );
    });

    expect(parseCSVFile).not.toHaveBeenCalled();
    expect(parseLLMFile).toHaveBeenCalledTimes(1);
  });
});

/**
 * A 20,000-row statement crashed the tab, and a longer one cannot be imported
 * in one pass either (w5/1532): past the row limit the file is refused once
 * read, naming the limit, and never offered to AI parsing.
 */
describe("useMultiStageParser row limit", () => {
  beforeEach(() => {
    parseCSVFile.mockReset();
    parseLLMFile.mockReset();
  });

  const rowsOf = (count: number, errors?: string[]): ParsedRow[] =>
    Array.from({ length: count }, (_, index) => ({
      id: `row-${index}`,
      date: "2026-01-01",
      payee: "QA",
      description: "Row",
      amount: -1,
      amountInput: "-1",
      errors,
    }));

  it("takes a file at the limit", async () => {
    const atLimit: CSVParseResult = {
      rows: rowsOf(MAX_IMPORT_ROWS),
      validCount: MAX_IMPORT_ROWS,
      errorCount: 0,
      hasErrors: false,
    };
    parseCSVFile.mockResolvedValue(atLimit);

    const { result } = renderHook(() => useMultiStageParser());
    let parsed: CSVParseResult | null | undefined;
    await act(async () => {
      parsed = await result.current.parseFile(csvFile("year.csv"));
    });

    expect(MAX_IMPORT_ROWS).toBeGreaterThanOrEqual(20_000);
    expect(parsed).toBe(atLimit);
    expect(result.current.stage).toBe("complete");
  });

  it.each([
    ["readable rows", undefined],
    ["rows the client could not read", ["Unsupported CSV columns"]],
  ])(
    "refuses a file past the limit with %s, naming it, without an AI offer",
    async (_, errors) => {
      const rows = rowsOf(MAX_IMPORT_ROWS + 1, errors);
      parseCSVFile.mockResolvedValue({
        rows,
        validCount: errors ? 0 : rows.length,
        errorCount: errors ? rows.length : 0,
        hasErrors: Boolean(errors),
      } satisfies CSVParseResult);

      const { result } = renderHook(() => useMultiStageParser());
      let refusal: unknown;
      await act(async () => {
        await result.current
          .parseFile(csvFile("decade.csv"))
          .catch((err: unknown) => {
            refusal = err;
          });
      });

      expect(refusal).toBeInstanceOf(CsvTooManyRowsError);
      expect(refusal).toMatchObject({
        rows: MAX_IMPORT_ROWS + 1,
        limit: MAX_IMPORT_ROWS,
      });
      expect(result.current.stage).toBe("error");
      expect(result.current.error).toBe(refusal);

      await act(async () => {
        await result.current.parseWithAi();
      });
      expect(parseLLMFile).not.toHaveBeenCalled();
    },
  );
});
