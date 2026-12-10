import { useState, useEffect, useId, useMemo, useRef } from "react";
import { AlertCircle, CheckCircle } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/common/components/ui/table";
import { Badge } from "@/common/components/ui/badge";
import { useTranslations } from "@/common/hooks/use-translations";
import { EditablePreviewRow } from "./editable-preview-row";
import { DateOrderNotice } from "./date-order-notice";
import { RowPagination } from "../../row-pagination";
import { clampPage, ROWS_PER_PAGE } from "../../../lib/row-pages";
import type { ParsedRow, CSVParseResult, DateOrder } from "../../../types";
import { createParsedRowId, withDateOrder } from "../../../utils/csv-validator";

interface ImportPreviewTableProps {
  result: CSVParseResult;
  onResultChange?: (result: CSVParseResult) => void;
}

function withStableRowIds(rows: ParsedRow[]): ParsedRow[] {
  return rows.map((row) =>
    row.id ? row : { ...row, id: createParsedRowId() },
  );
}

const hasRowErrors = (row: ParsedRow) => Boolean(row.errors?.length);

/**
 * A file longer than one page lists its rows with errors first, so the
 * reader fixes them without paging through the statement (w5/1532). The
 * order is taken once, when the rows arrive: a row the reader repairs stays
 * where it is rather than jumping away mid-edit. `null` keeps the file's
 * order.
 */
function errorsFirstOrder(rows: ParsedRow[]): string[] | null {
  if (rows.length <= ROWS_PER_PAGE) return null;
  const failing = rows.filter(hasRowErrors);
  if (failing.length === 0) return null;
  return [...failing, ...rows.filter((row) => !hasRowErrors(row))].map(
    (row) => row.id,
  );
}

/**
 * Row positions in `order`. Edits keep a row's id and the order is taken
 * again whenever rows arrive, so it names every row but the deleted ones.
 */
function orderedIndices(rows: ParsedRow[], order: string[]): number[] {
  const at = new Map(rows.map((row, index) => [row.id, index]));
  return order.flatMap((id) => {
    const index = at.get(id);
    return index === undefined ? [] : [index];
  });
}

export function ImportPreviewTable({
  result,
  onResultChange,
}: ImportPreviewTableProps) {
  const { t } = useTranslations();
  const titleId = useId();
  const validCountId = useId();
  const errorCountId = useId();
  const [editableRows, setEditableRows] = useState<ParsedRow[]>(() =>
    withStableRowIds(result.rows),
  );
  const [rowOrder, setRowOrder] = useState(() =>
    errorsFirstOrder(editableRows),
  );
  const [page, setPage] = useState(0);
  const tableRef = useRef<HTMLDivElement>(null);
  // The rows this table already holds: the ones it mounted with, then the
  // ones it last handed to `onResultChange`, which come back as
  // `result.rows`. An edit keeps the order and the page it was made on, and
  // a 20,000-row file is not ordered again for it.
  const committedRows = useRef<ParsedRow[]>(result.rows);

  // Update local state when result prop changes (e.g., new file uploaded)
  // This is necessary to sync external state with internal editable state
  useEffect(() => {
    if (result.rows === committedRows.current) return;
    const rows = withStableRowIds(result.rows);
    setEditableRows(rows); // eslint-disable-line react-hooks/set-state-in-effect
    setRowOrder(errorsFirstOrder(rows));
    setPage(0);
  }, [result.rows]);

  // Calculate counts from current editable rows
  const errorCount = editableRows.filter(hasRowErrors).length;
  const validCount = editableRows.length - errorCount;
  const hasErrors = errorCount > 0;

  // The rest of the result (the assumed date order, how it was read) stays
  // with the rows the reader changes.
  const commitRows = (
    newRows: ParsedRow[],
    changes: Partial<CSVParseResult> = {},
  ) => {
    committedRows.current = newRows;
    setEditableRows(newRows);
    const newErrorCount = newRows.filter(hasRowErrors).length;
    onResultChange?.({
      ...result,
      ...changes,
      rows: newRows,
      validCount: newRows.length - newErrorCount,
      errorCount: newErrorCount,
      hasErrors: newErrorCount > 0,
    });
  };

  const handleRowChange = (index: number, updatedRow: ParsedRow) => {
    const newRows = [...editableRows];
    newRows[index] = updatedRow;
    commitRows(newRows);
  };

  const handleRowDelete = (index: number) => {
    commitRows(editableRows.filter((_, i) => i !== index));
  };

  const assumedDateOrder = result.assumedDateOrder;
  const handleDateOrderChange = (order: DateOrder) => {
    if (!assumedDateOrder) return;
    // Every ambiguous date is read again, so the errors are ordered afresh.
    const rows = withDateOrder(editableRows, order);
    setRowOrder(errorsFirstOrder(rows));
    setPage(0);
    commitRows(rows, {
      assumedDateOrder: { ...assumedDateOrder, order },
    });
  };

  // One page of rows is mounted; the counts above cover every row.
  const shownPage = clampPage(page, editableRows.length);
  const ordered = useMemo(
    () => (rowOrder ? orderedIndices(editableRows, rowOrder) : null),
    [editableRows, rowOrder],
  );
  const pageStart = shownPage * ROWS_PER_PAGE;
  const pageEnd = Math.min(pageStart + ROWS_PER_PAGE, editableRows.length);
  const pageIndices = ordered
    ? ordered.slice(pageStart, pageEnd)
    : Array.from({ length: pageEnd - pageStart }, (_, i) => pageStart + i);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle>
              <h2
                id={titleId}
                tabIndex={-1}
                aria-describedby={`${validCountId} ${errorCountId}`}
              >
                {t("importer.preview.title")}
              </h2>
            </CardTitle>
            <CardDescription>
              {t("importer.preview.description")}
            </CardDescription>
          </div>
          <div className="flex gap-2">
            <Badge
              id={validCountId}
              variant="outline"
              className="flex items-center gap-1"
            >
              <CheckCircle className="w-3 h-3 text-primary" />
              {t("importer.preview.validCount", { count: validCount })}
            </Badge>
            {hasErrors ? (
              <Badge
                id={errorCountId}
                variant="destructive"
                className="flex items-center gap-1"
              >
                <AlertCircle className="w-3 h-3" />
                {t("importer.preview.errorsCount", { count: errorCount })}
              </Badge>
            ) : (
              <span id={errorCountId} hidden>
                {t("importer.preview.errorsCount", { count: 0 })}
              </span>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {result.skippedLines ? (
          // The header was below the first line: say how many lines of text
          // above it were left out, so nothing goes missing unseen (w5/1530).
          <p className="mb-4 rounded-lg border bg-muted/50 p-4 text-sm">
            {t("importer.preview.skippedLines", {
              count: result.skippedLines,
            })}
          </p>
        ) : null}
        {assumedDateOrder && (
          <DateOrderNotice
            order={assumedDateOrder.order}
            example={assumedDateOrder.example}
            onOrderChange={handleDateOrderChange}
          />
        )}
        {rowOrder && (
          <p className="mb-3 text-sm text-muted-foreground">
            {t("importer.preview.errorsListedFirst")}
          </p>
        )}
        <div ref={tableRef} className="rounded-md border scroll-mt-4">
          <Table className="min-w-[760px]" aria-labelledby={titleId}>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[60px]">
                  {t("importer.preview.row")}
                </TableHead>
                <TableHead className="w-[120px] ps-4">
                  {t("importer.preview.date")}
                </TableHead>
                <TableHead className="w-[150px] ps-4">
                  {t("importer.preview.payee")}
                </TableHead>
                <TableHead className="ps-4">
                  {t("importer.preview.description_column")}
                </TableHead>
                <TableHead className="w-[120px] text-end">
                  {t("importer.preview.amount")}
                </TableHead>
                <TableHead className="w-[80px]">
                  {t("importer.preview.actions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {editableRows.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="text-center text-muted-foreground"
                  >
                    {t("importer.preview.noData")}
                  </TableCell>
                </TableRow>
              ) : (
                pageIndices.map((index) => (
                  <EditablePreviewRow
                    key={editableRows[index].id}
                    row={editableRows[index]}
                    index={index}
                    onChange={handleRowChange}
                    onDelete={handleRowDelete}
                  />
                ))
              )}
            </TableBody>
          </Table>
        </div>
        <RowPagination
          total={editableRows.length}
          page={shownPage}
          onPageChange={setPage}
          pageStartRef={tableRef}
          className="mt-4"
        />

        {hasErrors && (
          <div className="mt-4 p-4 bg-destructive/10 border border-destructive/20 rounded-lg">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-5 h-5 text-destructive mt-0.5" />
              <div className="text-sm">
                <p className="font-medium text-destructive">
                  {t("importer.preview.validationErrorsTitle")}
                </p>
                <p className="text-destructive/80 mt-1">
                  {t("importer.preview.validationErrorsMessage")}
                </p>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
