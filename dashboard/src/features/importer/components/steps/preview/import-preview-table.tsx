import { useState, useEffect, useId } from "react";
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

  // Update local state when result prop changes (e.g., new file uploaded)
  // This is necessary to sync external state with internal editable state
  useEffect(() => {
    setEditableRows(withStableRowIds(result.rows)); // eslint-disable-line react-hooks/set-state-in-effect
  }, [result.rows]);

  // Calculate counts from current editable rows
  const validCount = editableRows.filter(
    (row) => !row.errors || row.errors.length === 0,
  ).length;
  const errorCount = editableRows.filter(
    (row) => row.errors && row.errors.length > 0,
  ).length;
  const hasErrors = errorCount > 0;

  // The rest of the result (the assumed date order, how it was read) stays
  // with the rows the reader changes.
  const commitRows = (
    newRows: ParsedRow[],
    changes: Partial<CSVParseResult> = {},
  ) => {
    setEditableRows(newRows);
    const newErrorCount = newRows.filter(
      (row) => row.errors && row.errors.length > 0,
    ).length;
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
    commitRows(withDateOrder(editableRows, order), {
      assumedDateOrder: { ...assumedDateOrder, order },
    });
  };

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
        {assumedDateOrder && (
          <DateOrderNotice
            order={assumedDateOrder.order}
            example={assumedDateOrder.example}
            onOrderChange={handleDateOrderChange}
          />
        )}
        <div className="rounded-md border">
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
                editableRows.map((row, index) => (
                  <EditablePreviewRow
                    key={row.id}
                    row={row}
                    index={index}
                    onChange={handleRowChange}
                    onDelete={handleRowDelete}
                  />
                ))
              )}
            </TableBody>
          </Table>
        </div>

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
