import { useState, useCallback } from "react";
import { useTranslations } from "@/common/hooks/use-translations";
import { useDateLocale } from "@/common/hooks/use-date-locale";
import { getDisplayPattern } from "@/common/components/ui/date-picker-utils";
import type {
  ParsedRow,
  CSVParseResult,
  CsvFileFailure,
  DateOrder,
} from "../types";
import {
  CsvEmptyError,
  CsvEncodingError,
  decodeCsvBytes,
} from "../utils/decode-csv-bytes";
import {
  isValidRowFormat,
  detectHeaderRow,
  buildParsedRow,
  createParsedRowId,
  dateOrderOfPattern,
  findPostingColumn,
  HEADERLESS_WIDTH,
  readDateColumn,
  recordWidthOf,
  resolveDecimalConvention,
  type ImportColumnField,
} from "../utils/csv-validator";

const UNSUPPORTED_LAYOUT_ERROR =
  "Unsupported CSV columns. Expected Date, Description (or Narration) and Amount once each, and at most one Payee — in any order.";

type ParseRecordsResult =
  | { ok: true; records: string[][] }
  | { ok: false; error: string; record: number };

const DELIMITERS = [",", ";", "\t"] as const;

/**
 * The first nonblank record's text, up to its newline outside quotes. The
 * reader skips empty and whitespace-only records, so a file opening with
 * them must not leave nothing to detect its delimiter from (w4/311).
 */
function firstRecordText(text: string): string {
  let inQuotes = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (text[i] === "\n" || text[i] === "\r")) {
      const record = text.slice(start, i);
      if (record.trim() !== "") return record;
      start = i + 1;
    }
  }
  return text.slice(start);
}

/**
 * The field separator a bank export uses. Most European banks write `;`
 * (their decimal mark is the comma), some exports use tabs. A supported
 * header decides it, then any recognized header, so a refusal can name the
 * file's own columns; otherwise the delimiter that splits the first record
 * into the four import columns; otherwise a comma.
 */
function detectDelimiter(text: string): string {
  const first = firstRecordText(text);
  const split = (delimiter: string) => {
    const parsed = parseRecords(first, delimiter);
    return parsed.ok ? (parsed.records[0] ?? []) : [];
  };
  const headers = DELIMITERS.map((delimiter) => ({
    delimiter,
    header: detectHeaderRow(split(delimiter)),
  }));
  const named =
    headers.find(({ header }) => header.isHeader && header.supported) ??
    headers.find(({ header }) => header.isHeader);
  if (named) return named.delimiter;
  const fourColumns = DELIMITERS.filter((delimiter) =>
    isValidRowFormat(split(delimiter)),
  );
  return fourColumns.length === 1 ? fourColumns[0] : ",";
}

/**
 * Parse logical CSV records from the full input, carrying quote state across
 * physical line endings (RFC 4180). Newlines separate records only outside
 * quotes; CRLF inside a quoted field is preserved as a single `\n`. The field
 * delimiter (`,`, `;` or tab) is detected from the first record.
 */
export function parseCSVRecords(content: string): ParseRecordsResult {
  const text = content.replace(/^\uFEFF/, "");
  return parseRecords(text, detectDelimiter(text));
}

function parseRecords(text: string, delimiter: string): ParseRecordsResult {
  const records: string[][] = [];
  let columns: string[] = [];
  let currentField = "";
  let inQuotes = false;
  // A quoted field has closed: only padding, the delimiter or the record's
  // end may follow. Joining `"vendor"tail` or reading `"1"2.50` as 12.50
  // invented values the file never held (w4/308).
  let afterQuote = false;
  // The record an open quote began in, for an unterminated quote's error.
  let quoteRecord = 0;
  let i = 0;

  const malformed = (
    what: string,
    record = records.length + 1,
  ): ParseRecordsResult => ({
    ok: false,
    error: `${what} in CSV record ${record}`,
    record,
  });

  const pushRecord = () => {
    columns.push(currentField.trim());
    currentField = "";
    // Skip blank physical lines (a single empty field after trim).
    if (!(columns.length === 1 && columns[0] === "")) {
      records.push(columns);
    }
    columns = [];
  };

  while (i < text.length) {
    const char = text[i];

    if (inQuotes) {
      if (char === '"') {
        // RFC 4180: "" inside a quoted field is one literal ".
        if (i + 1 < text.length && text[i + 1] === '"') {
          currentField += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        afterQuote = true;
        i += 1;
        continue;
      }
      if (char === "\r") {
        currentField += "\n";
        i += text[i + 1] === "\n" ? 2 : 1;
        continue;
      }
      currentField += char;
      i += 1;
      continue;
    }

    if (char === delimiter) {
      columns.push(currentField.trim());
      currentField = "";
      afterQuote = false;
      i += 1;
      continue;
    }
    if (char === "\r" || char === "\n") {
      i += char === "\r" && text[i + 1] === "\n" ? 2 : 1;
      pushRecord();
      afterQuote = false;
      continue;
    }
    if (afterQuote) {
      // Fields are trimmed, so padding before the delimiter is harmless.
      if (char === " " || char === "\t") {
        i += 1;
        continue;
      }
      return malformed("Unexpected text after a quoted field");
    }
    if (char === '"') {
      if (currentField.trim() !== "") {
        return malformed("Unexpected quote inside an unquoted field");
      }
      currentField = "";
      inQuotes = true;
      quoteRecord = records.length + 1;
      i += 1;
      continue;
    }

    currentField += char;
    i += 1;
  }

  if (inQuotes) {
    return malformed("Unterminated quoted field", quoteRecord);
  }

  // Final record when the file does not end with a newline.
  if (currentField.length > 0 || columns.length > 0) {
    pushRecord();
  }

  return { ok: true, records };
}

/** A whole-file failure: one diagnostic row, nothing importable. */
function fileLevelFailure(
  error: string,
  fileFailure: CsvFileFailure,
): CSVParseResult {
  return {
    rows: [
      {
        id: createParsedRowId(),
        date: "",
        payee: "",
        description: "",
        amount: 0,
        amountInput: "",
        errors: [error],
      },
    ],
    validCount: 0,
    errorCount: 1,
    hasErrors: true,
    fileFailure,
  };
}

/**
 * Read a data record into import fields.
 *
 * With a header, values are taken by the column name the file declared, so a
 * `Date,Payee,Amount,Description` export keeps its amount in `amount` instead
 * of silently swapping in the description. Headerless files keep the documented
 * canonical order.
 */
function readRecordFields(
  columns: string[],
  fields: (ImportColumnField | null)[] | null,
): { date: string; payee: string; description: string; amountInput: string } {
  if (!fields) {
    const [date = "", payee = "", description = "", amountInput = ""] = columns;
    return { date, payee, description, amountInput };
  }

  const valueOf = (field: ImportColumnField) =>
    columns[fields.indexOf(field)] ?? "";

  return {
    date: valueOf("date"),
    payee: valueOf("payee"),
    description: valueOf("description"),
    amountInput: valueOf("amount"),
  };
}

/**
 * Parse CSV text into preview rows. `fallbackDateOrder` reads a date column
 * no cell decides (`03/04/2026`); the result reports it as
 * `assumedDateOrder`.
 */
export function parseCSVContent(
  content: string,
  fallbackDateOrder: DateOrder,
): CSVParseResult {
  const parsed = parseCSVRecords(content);

  if (!parsed.ok) {
    return fileLevelFailure(parsed.error, {
      kind: "malformed",
      record: parsed.record,
    });
  }

  const { records } = parsed;
  if (records.length === 0) {
    return {
      rows: [],
      validCount: 0,
      errorCount: 0,
      hasErrors: false,
    };
  }

  const afterFirst = records.slice(1);
  const header = detectHeaderRow(records[0], afterFirst);
  // A header we recognize but cannot map must fail loudly: guessing a
  // position would emit plausible-but-wrong amounts.
  if (header.isHeader && !header.supported) {
    return fileLevelFailure(UNSUPPORTED_LAYOUT_ERROR, { kind: "columns" });
  }

  const hasHeader = header.isHeader;
  const columnFields = hasHeader ? header.fields : null;
  const dataRecords = hasHeader ? afterFirst : records;
  const width = hasHeader ? recordWidthOf(records[0]) : HEADERLESS_WIDTH;
  const read = dataRecords.map((columns) => ({
    columns,
    wellFormed: isValidRowFormat(columns, width),
    fields: readRecordFields(columns, columnFields),
  }));
  const wellFormed = read.filter((record) => record.wellFormed);

  // An extra column (`Balance`) is ignored only when ignoring it cannot
  // change what a row posts: a currency, a second amount or a debit/credit
  // direction is refused, naming the column (w5/1446).
  const postingColumn = columnFields
    ? findPostingColumn(
        records[0],
        columnFields,
        wellFormed.map((record) => record.columns),
      )
    : null;
  if (postingColumn) {
    return fileLevelFailure(
      `Unsupported CSV column "${postingColumn.column}": it changes what a row posts (${postingColumn.role}).`,
      { kind: "posting-column", ...postingColumn },
    );
  }

  // One decimal mark per amount column, decided from every cell (w0/007),
  // and one day/month order per date column (w5/1481).
  const convention = resolveDecimalConvention(
    wellFormed.map((record) => record.fields.amountInput),
  );
  const columnConvention = {
    decimalComma: convention.decimalComma,
    decimalMixed: convention.mixed,
    // A bank export of date, description and amount has no payee to read.
    payeeOptional: columnFields !== null && !columnFields.includes("payee"),
  };
  const dateColumn = readDateColumn(
    wellFormed.map((record) => record.fields.date),
    fallbackDateOrder,
  );
  const columnDates = dateColumn.dates.values();

  const rows: ParsedRow[] = read.map(({ columns, wellFormed, fields }, idx) => {
    if (!wellFormed) {
      const rowNum = idx + (hasHeader ? 2 : 1);
      const error = `Row ${rowNum}: Expected ${width.max} columns, got ${columns.length}`;
      return {
        id: createParsedRowId(),
        date: fields.date,
        payee: fields.payee,
        description: fields.description,
        amount: 0,
        amountInput: fields.amountInput,
        structuralError: error,
        errors: [error],
      };
    }
    const { dateMixedOrder, ...date } = columnDates.next().value!;
    return buildParsedRow(
      { ...fields, ...date },
      { ...columnConvention, dateMixedOrder },
    );
  });

  const errorCount = rows.filter(
    (row) => row.errors && row.errors.length > 0,
  ).length;
  const validCount = rows.length - errorCount;
  const hasUnsupportedPrecision = rows.some(
    (row) => row.amountFailureReason === "unsupported-precision",
  );
  // The file named columns we read and every record has them: whatever is
  // wrong is in the values, for the Preview to show and the reader to fix.
  // Headerless files and records of the wrong width stay unreadable.
  const recognizedLayout = hasHeader && wellFormed.length === read.length;

  return {
    rows,
    validCount,
    errorCount,
    hasErrors: errorCount > 0,
    blockLlmFallback: hasUnsupportedPrecision
      ? "unsupported-precision"
      : recognizedLayout
        ? "recognized-layout"
        : undefined,
    ...(dateColumn.reading.kind === "assumed"
      ? {
          assumedDateOrder: {
            order: dateColumn.reading.order,
            example: dateColumn.reading.example,
          },
        }
      : {}),
  };
}

/**
 * Hook for parsing CSV files
 */
export function useCSVParser() {
  const { t } = useTranslations();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A date column no cell decides is read in the app language's order, the
  // one its date fields take typed dates in.
  const fallbackDateOrder = dateOrderOfPattern(
    getDisplayPattern(useDateLocale()),
  );

  /**
   * Parse CSV content string
   */
  const parseCSV = useCallback(
    (content: string): CSVParseResult =>
      parseCSVContent(content, fallbackDateOrder),
    [fallbackDateOrder],
  );

  /**
   * Parse CSV file
   */
  const parseFile = useCallback(
    (file: File): Promise<CSVParseResult> => {
      return new Promise((resolve, reject) => {
        setIsLoading(true);
        setError(null);

        const reader = new FileReader();

        reader.onload = (e) => {
          try {
            const bytes = new Uint8Array(e.target?.result as ArrayBuffer);
            const text = decodeCsvBytes(bytes);
            if (!text.trim()) throw new CsvEmptyError();
            const result = parseCSV(text);
            setIsLoading(false);
            resolve(result);
          } catch (err) {
            if (err instanceof CsvEmptyError) {
              setError(t("importer.error.emptyFileDescription"));
              setIsLoading(false);
              reject(err);
              return;
            }
            if (err instanceof CsvEncodingError) {
              setError(t("importer.error.notUtf8Description"));
              setIsLoading(false);
              reject(err);
              return;
            }
            console.error("Failed to parse CSV:", err);
            const errorMessage = t("importer.error.failedToParse");
            setError(errorMessage);
            setIsLoading(false);
            reject(new Error(errorMessage));
          }
        };

        reader.onerror = () => {
          const errorMessage = t("importer.error.failedToParse");
          setError(errorMessage);
          setIsLoading(false);
          reject(new Error(errorMessage));
        };

        reader.readAsArrayBuffer(file);
      });
    },
    [parseCSV, t],
  );

  return {
    parseFile,
    parseCSV,
    isLoading,
    error,
  };
}
