/**
 * Types for multi-format importer feature
 */
import type { AddEntryInput } from "@/graphql/definitions";

export type FileFormat = "csv" | "pdf" | "ofx" | "image" | "unknown";

export type ParseMethod = "client-csv" | "server-llm" | "failed";

export type ParseStage =
  | "idle"
  | "detecting"
  | "client-parsing"
  | "server-parsing"
  /** A CSV the client could not read; AI parsing waits for the user's yes. */
  | "ai-offer"
  | "complete"
  | "error";

/**
 * Which part of a numeric bank date comes first: the day (`25/08/2026`,
 * `dmy`) or the month (`08/25/2026`, `mdy`).
 */
export type DateOrder = "dmy" | "mdy";

/** Two cells of one date column that prove opposite day/month orders. */
export type MixedDateOrder = { dayFirst: string; monthFirst: string };

/** A column beyond the four import fields that changes what a row posts. */
export type PostingColumn = {
  /** The column's name as the header writes it; empty when it is blank. */
  column: string;
  role: "currency" | "direction" | "amount";
  /** Where a blank-headed column stands, counting from 1 (w1/625). */
  position?: number;
};

/**
 * An amount column whose header names its currency: N26's `Amount (EUR)`,
 * DKB's `Betrag (€)`.
 */
export type AmountColumnCurrency = {
  /** The column's name as the header writes it. */
  column: string;
  /**
   * The currencies the header's code or symbol can mean, one of which every
   * amount in the column is in: `["EUR"]` for `(EUR)` and `(€)`, all five
   * of `£`'s for `(£)`.
   */
  currencies: readonly string[];
};

export type ParsedRow = {
  /** Stable UI identity for preview row forms; not submitted to the API. */
  id: string;
  /** `YYYY-MM-DD` once read, else the cell as written. */
  date: string;
  /**
   * The date cell as the file wrote it (`03/04/2026`) when no date in its
   * column decided day or month first; switching the order re-reads it.
   */
  dateInput?: string;
  /**
   * The column proves both day-first and month-first dates, so this row's
   * date was refused until it is written `YYYY-MM-DD`.
   */
  dateMixedOrder?: MixedDateOrder;
  /** Empty when the file names no payee column (`payeeOptional`). */
  payee: string;
  /**
   * The file has no payee column (a bank export of date, description and
   * amount), so the row may have no payee; one written in Preview is kept.
   */
  payeeOptional?: boolean;
  description: string;
  /**
   * The file's `Type` or `Category` cell, which no import field keeps, calls
   * this row a payment made to the card (`isCardPayment`).
   */
  paymentKind?: boolean;
  /** Numeric amount when the row is valid; placeholder 0 when invalid. */
  amount: number;
  /** Raw amount token kept for editing and distinguishing invalid input from 0. */
  amountInput: string;
  /**
   * Structured amount rejection from `parseAmount` — used to block LLM
   * fallback without matching English error strings.
   */
  amountFailureReason?: "empty" | "invalid" | "unsupported-precision";
  /** The source column writes comma decimals (`1.000,00`); edits re-parse with it. */
  decimalComma?: boolean;
  /**
   * The source column mixes point and comma decimals, so the parser refused
   * the row; an edit re-reads the amount on its own.
   */
  decimalMixed?: boolean;
  /**
   * The source record had the wrong number of fields. Editing its four cells
   * cannot resolve that, so an edited row keeps this reason in `errors` and
   * stays out of the import until it is removed or the file is corrected and
   * uploaded again (w4/972).
   */
  structuralError?: string;
  errors?: string[];
};

export type ImportTransaction = {
  rowIndex: number;
  /** Canonical ledger calendar day (`YYYY-MM-DD`); never a zone-bound instant. */
  date: string;
  payee: string;
  description: string;
  /**
   * Signed bank-account movement for `sourceAccount` (negative = expense out of
   * the bank, positive = income/refund into the bank). Target gets the negation.
   * A plain decimal string normalized from the CSV token, never a double, so
   * `0.00000001` and 20-digit amounts reach the ledger as written.
   */
  amount: string;
  sourceAccount: string;
  targetAccount: string;
  currency: string;
};

export type ImportStep =
  | "upload"
  | "preview"
  | "configure"
  | "importing"
  | "finish";

export type ImportResult = {
  success: boolean;
  /**
   * Why the ledger refused the batch, or that it gave no answer; always set
   * when `success` is false.
   */
  message: string | null;
  successCount: number;
  /**
   * The call that got no answer, if one did: the `count` rows after the first
   * `successCount` may be in the ledger (w31-routine/783). None of these when
   * it was an earlier call under the same `requestId`. `known` says that the
   * server has had that one, and so refused other rows.
   */
  unanswered?: { requestId: string; count: number; known: boolean };
  /**
   * Set when the ledger refused a call for the errors it would add, which
   * `message` names. The rows may be right all the same: once the user says so,
   * this has the next attempt send them as they are. It holds for the rows of
   * that call alone, so an error in a later one is asked about in its turn
   * (w31-routine/807).
   */
  allow?: () => void;
};

/**
 * Sends the batch, with the accounts the reader chose to open. `earlierId`
 * names an earlier call that got no answer, and the rows go out under it: the
 * server takes one request under an id, so either these are booked or those
 * were. The same rows are booked once.
 */
export type SubmitImport = (
  transactions: ImportTransaction[],
  openEntries?: readonly AddEntryInput[],
  earlierId?: string,
) => Promise<ImportResult>;

export type CSVParseResult = {
  rows: ParsedRow[];
  validCount: number;
  errorCount: number;
  hasErrors: boolean;
  /**
   * When set, multi-stage parsing must keep these rows for repair and must
   * not fall through to LLM — even if `validCount` is 0: an amount the
   * representability guard refused (`unsupported-precision`), or a header the
   * parser recognized whose records all carry its columns
   * (`recognized-layout`), so their errors are the reader's to fix and a
   * header-only file is honestly empty (w4/961).
   */
  blockLlmFallback?: "unsupported-precision" | "recognized-layout";
  /** The server's AI read these rows; reading them again spends AI tokens. */
  readByAi?: boolean;
  /**
   * No date decided day or month first, so the app language's order was
   * used; `example` is a cell the other order reads differently. The
   * Preview names the order and lets the reader switch it.
   */
  assumedDateOrder?: { order: DateOrder; example: string };
  /** Why nothing in the file could be read, for the AI offer to say. */
  fileFailure?: CsvFileFailure;
  /**
   * Lines of text above the header row (an account name, a statement
   * period, Excel's `sep=;`) left out of the rows, for Preview to say
   * (w5/1530).
   */
  skippedLines?: number;
  /**
   * The amount column's header names the currency its amounts are written
   * in, so Configure refuses to post them in another (w1/561).
   */
  amountCurrency?: AmountColumnCurrency;
};

/**
 * Why the free CSV reading refused a whole file: a record that is not valid
 * CSV, a header that does not name date, description and amount once each
 * (and payee at most once), a header whose column names it does not know,
 * or an extra column that changes what a row posts.
 */
export type CsvFileFailure =
  | { kind: "malformed"; record: number }
  /** `line`: the header's line in the file, when lines above it were skipped. */
  | { kind: "columns"; line?: number }
  /**
   * The line above the transactions names columns, but none Smart Import
   * reads; reading the rows by position would take the wrong column for the
   * amount (w5/1561). `columns` are its cells as the file writes them.
   */
  | { kind: "unknown-header"; line: number; columns: string[] }
  | ({ kind: "posting-column" } & PostingColumn);

/**
 * Workflow state for the import process
 */
export type WorkflowState = {
  currentStep: ImportStep;
  parseResult: CSVParseResult | null;
  selectedFileName: string;
};
