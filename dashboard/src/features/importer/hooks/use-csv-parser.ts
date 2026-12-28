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
  findUnknownHeader,
  HEADER_SEARCH_RECORDS,
  HEADERLESS_WIDTH,
  isIncomingAmount,
  readDateColumn,
  recordWidthOf,
  resolveDecimalConvention,
  type ImportColumnField,
} from "../utils/csv-validator";
import { isCardPayment, isKindHeader } from "../utils/card-sign";

const UNSUPPORTED_LAYOUT_ERROR =
  "Unsupported CSV columns. Expected Date, Description (or Narration) and Amount once each, and at most one Payee — in any order.";

type ParseRecordsResult =
  | { ok: true; records: string[][] }
  | { ok: false; error: string; record: number };

const DELIMITERS = [",", ";", "\t"] as const;

/** Excel's first line, naming the field separator: `sep=;`. */
const SEP_LINE = /^[ \t]*"?sep=([^\r\n"])"?[ \t]*$/i;

type HeadRecord = { start: number; text: string };

/**
 * The first `limit` nonblank records, each with its text up to its newline
 * outside quotes and where it starts. The reader skips empty, whitespace-only
 * and `""` records, so a file opening with them still has records to find
 * its header and delimiter in (w4/311), and the count matches its record
 * numbers.
 */
function headRecords(text: string, limit: number): HeadRecord[] {
  const head: HeadRecord[] = [];
  let inQuotes = false;
  let start = 0;
  const add = (end: number) => {
    const record = text.slice(start, end);
    if (record.replaceAll('"', "").trim() !== "") {
      head.push({ start, text: record });
    }
  };
  for (let i = 0; i < text.length && head.length < limit; i++) {
    if (text[i] === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (text[i] === "\n" || text[i] === "\r")) {
      add(i);
      start = i + 1;
    }
  }
  if (head.length < limit) add(text.length);
  return head;
}

const firstRecordOf = (text: string, delimiter: string): string[] => {
  const parsed = parseRecords(text, delimiter);
  return parsed.ok ? (parsed.records[0] ?? []) : [];
};

/** A line holding words or numbers, not only quotes and separators. */
const hasText = (record: string) => /[\p{L}\p{N}]/u.test(record);

/**
 * Without a header, the delimiter that splits the first record it decides
 * into the four import columns; otherwise the one that splits some record
 * into the most fields, so a refusal can name an unknown header's cells;
 * otherwise a comma.
 */
function headerlessDelimiter(head: readonly HeadRecord[]): string {
  for (const { text } of head) {
    const fourColumns = DELIMITERS.filter((delimiter) =>
      isValidRowFormat(firstRecordOf(text, delimiter)),
    );
    if (fourColumns.length === 1) return fourColumns[0];
  }
  let widest = { delimiter: ",", width: 1 };
  for (const { text } of head) {
    for (const delimiter of DELIMITERS) {
      const width = firstRecordOf(text, delimiter).length;
      if (width > widest.width) widest = { delimiter, width };
    }
  }
  return widest.delimiter;
}

/** Where a file's table starts, and how its fields are separated. */
type CsvTable = {
  delimiter: string;
  /** Offset of the header's record, or of what follows a `sep=` line. */
  start: number;
  /** Nonblank records before `start`, so record numbers count from the file's top. */
  recordsAbove: number;
  /** Lines of text above a recognized header, the `sep=` line among them. */
  skippedLines: number;
};

/**
 * Find the header among the first records, as `bea import` does, instead
 * of only in the first one (w5/1530). Lines above it (an account name, a
 * statement period, a blank line) are left out, and its record decides the
 * delimiter, so a quoted `;` preamble is not read as broken `,` CSV. Excel's
 * `sep=<c>` first line names the delimiter itself. A supported header
 * wins over one that is only recognized, so a refusal can name the file's
 * own columns. Without a header the whole file is the table, read by
 * position.
 */
function locateTable(text: string): CsvTable {
  let delimiters: readonly string[] = DELIMITERS;
  let start = 0;
  let recordsAbove = 0;
  const [first] = headRecords(text, 1);
  const sep = first ? SEP_LINE.exec(first.text) : null;
  if (first && sep) {
    delimiters = [sep[1]];
    start = first.start + first.text.length;
    recordsAbove = 1;
  }
  const rest = text.slice(start);
  const head = headRecords(rest, HEADER_SEARCH_RECORDS);
  let textAbove = 0;
  for (const [index, record] of head.entries()) {
    const headers = delimiters.map((delimiter) => ({
      delimiter,
      header: detectHeaderRow(firstRecordOf(record.text, delimiter)),
    }));
    const named =
      headers.find(({ header }) => header.isHeader && header.supported) ??
      headers.find(({ header }) => header.isHeader);
    if (named) {
      return {
        delimiter: named.delimiter,
        start: start + record.start,
        recordsAbove: recordsAbove + index,
        skippedLines: recordsAbove + textAbove,
      };
    }
    if (hasText(record.text)) textAbove += 1;
  }
  return {
    delimiter: sep ? sep[1] : headerlessDelimiter(head),
    start,
    recordsAbove,
    skippedLines: 0,
  };
}

/** Where the nonblank record numbered `index` (from 0) starts in `text`. */
function recordOffset(text: string, index: number): number {
  return headRecords(text, index + 1)[index]?.start ?? 0;
}

/** The 1-based line of the file that `offset` falls on. */
function lineAt(text: string, offset: number): number {
  return (text.slice(0, offset).match(/\r\n|\r|\n/g)?.length ?? 0) + 1;
}

/**
 * Parse logical CSV records from `text`, carrying quote state across
 * physical line endings (RFC 4180). Newlines separate records only outside
 * quotes; CRLF inside a quoted field is preserved as a single `\n`.
 * `recordsAbove` numbers a malformed record from the file's top.
 */
function parseRecords(
  text: string,
  delimiter: string,
  recordsAbove = 0,
): ParseRecordsResult {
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
    error: `${what} in CSV record ${record + recordsAbove}`,
    record: record + recordsAbove,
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
 * A text cell without the spreadsheet's text guard: one leading `'`, which
 * keeps a spreadsheet from reading the cell as a number or formula. NatWest
 * and RBS start every text cell with it (`'EXAMPLE ENERGY`); kept, it opened
 * every description and payee. An apostrophe anywhere else (`McDonald's`)
 * stays, and so does the second of two (`''Twas`), as `bea import` reads a
 * payee, payer or narration cell (w1/577, w1/579).
 */
const withoutTextGuard = (cell: string) =>
  cell.startsWith("'") ? cell.slice(1).trim() : cell;

/**
 * Read a data record into import fields.
 *
 * With a header, values are taken by the column name the file declared, so a
 * `Date,Payee,Amount,Description` export keeps its amount in `amount` instead
 * of silently swapping in the description. A row that moves money in takes
 * its payee from the `payer` column when the header names one (DKB's
 * `Zahlungspflichtige*r`, w1/568). Headerless files keep the documented
 * canonical order. Payee and description are read `withoutTextGuard`.
 */
function readRecordFields(
  columns: string[],
  fields: (ImportColumnField | null)[] | null,
  payer: number | null,
): { date: string; payee: string; description: string; amountInput: string } {
  if (!fields) {
    const [date = "", payee = "", description = "", amountInput = ""] = columns;
    return {
      date,
      payee: withoutTextGuard(payee),
      description: withoutTextGuard(description),
      amountInput,
    };
  }

  const valueOf = (field: ImportColumnField) =>
    columns[fields.indexOf(field)] ?? "";
  const amountInput = valueOf("amount");

  return {
    date: valueOf("date"),
    payee: withoutTextGuard(
      payer !== null && isIncomingAmount(amountInput)
        ? (columns[payer] ?? "")
        : valueOf("payee"),
    ),
    description: withoutTextGuard(valueOf("description")),
    amountInput,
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
  const text = content.replace(/^\uFEFF/, "");
  const table = locateTable(text);
  const tableText = text.slice(table.start);
  const parsed = parseRecords(tableText, table.delimiter, table.recordsAbove);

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
    const line = lineAt(text, table.start);
    return fileLevelFailure(UNSUPPORTED_LAYOUT_ERROR, {
      kind: "columns",
      ...(line > 1 ? { line } : {}),
    });
  }

  // Nor is a header in words no alias knows read by position (w5/1561).
  const unknownHeader = header.isHeader ? null : findUnknownHeader(records);
  if (unknownHeader !== null) {
    const columns = records[unknownHeader].filter((cell) => cell !== "");
    const line = lineAt(
      text,
      table.start + recordOffset(tableText, unknownHeader),
    );
    return fileLevelFailure(
      `Unrecognized CSV header on line ${line}: ${columns.join(", ")}`,
      { kind: "unknown-header", line, columns },
    );
  }

  const hasHeader = header.isHeader;
  const columnFields = hasHeader ? header.fields : null;
  const dataRecords = hasHeader ? afterFirst : records;
  const width = hasHeader ? recordWidthOf(records[0]) : HEADERLESS_WIDTH;
  const read = dataRecords.map((columns) => ({
    columns,
    wellFormed: isValidRowFormat(columns, width),
    fields: readRecordFields(columns, columnFields, header.payer),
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
  const kindColumns = hasHeader
    ? records[0].flatMap((column, index) =>
        isKindHeader(column) ? [index] : [],
      )
    : [];

  const rows: ParsedRow[] = read.map(({ columns, wellFormed, fields }, idx) => {
    if (!wellFormed) {
      const rowNum = idx + (hasHeader ? 2 : 1) + table.recordsAbove;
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
      {
        ...columnConvention,
        dateMixedOrder,
        paymentKind: kindColumns.some((index) =>
          isCardPayment(columns[index] ?? ""),
        ),
      },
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
    ...(table.skippedLines > 0 ? { skippedLines: table.skippedLines } : {}),
    ...(header.amountCurrency ? { amountCurrency: header.amountCurrency } : {}),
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
