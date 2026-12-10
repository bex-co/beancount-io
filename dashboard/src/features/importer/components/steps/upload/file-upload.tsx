import { useCallback, useState } from "react";
import { Upload, FileText, AlertCircle, Download } from "lucide-react";
import { useHydrated } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { cn } from "@/common/lib/utils/utils";
import { useTranslations } from "@/common/hooks/use-translations";
import { useCSVParser } from "../../../hooks/use-csv-parser";
import { MAX_IMPORT_ROWS } from "../../../hooks/use-multi-stage-parser";
import type { CSVParseResult } from "../../../types";
import {
  detectFileFormat,
  imageFile,
  READABLE_IMAGE_EXTENSIONS,
  READABLE_IMAGE_TYPES,
} from "../../../utils/file-format-detector";

interface FileUploadProps {
  onParsed?: (result: CSVParseResult) => void;
  onFileSelected?: (file: File) => void;
}

const ALLOWED_EXTENSIONS = ["csv", "pdf", "ofx", "qfx"];

const ACCEPT = [
  ...ALLOWED_EXTENSIONS.map((ext) => `.${ext}`),
  ...READABLE_IMAGE_EXTENSIONS.map((ext) => `.${ext}`),
  "text/csv",
  "application/pdf",
  ...READABLE_IMAGE_TYPES,
].join(",");

/** Workbooks a reader can re-save as CSV from the app that opened them. */
const SPREADSHEET_EXTENSIONS = ["xlsx", "xlsm", "xls", "ods", "numbers"];

const CSV_FORMAT_EXAMPLE = `Date,Payee,Description,Amount
2025-12-01,Starbucks,Coffee Shop Purchase,-4.50
2025-12-02,Walmart,Grocery Store,-45.67
2025-12-03,Employer Inc,Salary Deposit,2500.00`;

export function FileUpload({ onParsed, onFileSelected }: FileUploadProps) {
  const { t } = useTranslations();
  const hydrated = useHydrated();
  const [isDragging, setIsDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  // A refused file is explained here, in the page, not in a blocking browser
  // alert (w2/128).
  const [rejection, setRejection] = useState<string | null>(null);
  const { parseFile, isLoading, error } = useCSVParser();

  const handleFile = useCallback(
    async (file: File) => {
      // Validate file size (10MB max for PDFs)
      const maxSize = 10 * 1024 * 1024; // 10MB
      if (file.size > maxSize) {
        setRejection(t("importer.upload.fileSizeError"));
        return;
      }

      // Validate file type (accept multiple formats)
      const extension = file.name.includes(".")
        ? file.name.split(".").pop()?.toLowerCase()
        : undefined;
      const image = imageFile(file);
      if (image) {
        // An image the AI cannot read would be uploaded only to be refused
        // (w5/1480): say which formats it reads instead.
        if (!image.readable) {
          setRejection(
            t("importer.upload.unsupportedImageError", {
              format: image.format,
            }),
          );
          return;
        }
      } else if (!extension || !ALLOWED_EXTENSIONS.includes(extension)) {
        setRejection(
          extension && SPREADSHEET_EXTENSIONS.includes(extension)
            ? t("importer.upload.spreadsheetFormatError", {
                extension: `.${extension}`,
              })
            : t("importer.upload.unsupportedFormatError"),
        );
        return;
      }

      // CSV already refuses empty files locally with guidance for bank exports.
      if (file.size === 0 && detectFileFormat(file) !== "csv") {
        setRejection(t("importer.error.emptyFile"));
        return;
      }

      setRejection(null);
      setSelectedFile(file);

      // If onFileSelected is provided, use that instead of parsing
      if (onFileSelected) {
        onFileSelected(file);
        return;
      }

      // Otherwise, use the built-in CSV parser
      try {
        const result = await parseFile(file);
        if (onParsed) {
          onParsed(result);
        }
      } catch (err) {
        console.error("Failed to parse CSV:", err);
      }
    },
    [t, parseFile, onParsed, onFileSelected],
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);

      const file = e.dataTransfer.files[0];
      if (file) {
        void handleFile(file);
      }
    },
    [handleFile],
  );

  const handleFileInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      // Take the file before clearing the input, which empties its list
      // (w4/129). Cleared, choosing the same path again after a refusal
      // sends a change, where Chrome would send none (w5/1313).
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) {
        void handleFile(file);
      }
    },
    [handleFile],
  );

  const handleButtonClick = useCallback(() => {
    document.getElementById("csv-upload")?.click();
  }, []);

  return (
    <>
      <div
        className={cn(
          "border border-dashed rounded-lg p-12 text-center transition-colors",
          isDragging ? "border-primary bg-primary/5" : "border-border",
          isLoading
            ? "opacity-50 pointer-events-none"
            : "cursor-pointer hover:border-primary/50",
        )}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <input
          type="file"
          id="csv-upload"
          className="hidden"
          accept={ACCEPT}
          onChange={handleFileInput}
          disabled={isLoading || !hydrated}
        />

        {/* Server-rendered controls do nothing until their handlers attach;
            say so rather than swallow the first click (w4/266). */}
        <div
          className={hydrated ? "cursor-pointer" : "pointer-events-none"}
          aria-disabled={hydrated ? undefined : true}
          onClick={hydrated ? handleButtonClick : undefined}
        >
          {isLoading ? (
            <div className="space-y-4">
              <Upload className="w-12 h-12 mx-auto text-muted-foreground animate-pulse" />
              <p className="text-sm text-muted-foreground">
                {t("importer.upload.parsingFile")}
              </p>
            </div>
          ) : selectedFile ? (
            <div className="space-y-4">
              <FileText className="w-12 h-12 mx-auto text-primary" />
              <div>
                <p className="text-sm font-medium">{selectedFile.name}</p>
                <p className="text-xs text-muted-foreground">
                  {(selectedFile.size / 1024).toFixed(2)} KB
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!hydrated}
                onClick={(e) => {
                  e.stopPropagation();
                  handleButtonClick();
                }}
              >
                {t("importer.upload.chooseDifferentFile")}
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <Upload className="w-12 h-12 mx-auto text-muted-foreground" />
              <div>
                <h2 tabIndex={-1} className="text-sm font-medium">
                  {t("importer.upload.dragAndDrop")}
                </h2>
                <p className="text-xs text-muted-foreground mt-1">
                  {t("importer.upload.supportedFormats")}
                </p>
                {/* A longer CSV is refused once read (w5/1532). */}
                <p className="text-xs text-muted-foreground">
                  {t("importer.upload.csvRowLimit", { count: MAX_IMPORT_ROWS })}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!hydrated}
                onClick={(e) => {
                  e.stopPropagation();
                  handleButtonClick();
                }}
              >
                {t("importer.upload.chooseFile")}
              </Button>
            </div>
          )}
        </div>
      </div>

      {(rejection ?? error) && (
        <Alert variant="destructive" className="mt-4">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{rejection ?? error}</AlertDescription>
        </Alert>
      )}

      <div className="mt-4 p-4 bg-muted rounded-lg text-sm">
        <div className="flex items-center mb-2 space-x-2">
          <p className="font-medium">{t("importer.upload.csvFormatExample")}</p>
          <a
            href="/lgasset/csv_transactions.csv"
            download="example_transactions.csv"
            className="text-xs hover:underline flex items-center gap-1"
            aria-label={t("importer.error.downloadCsvExample")}
          >
            <Download className="w-3 h-3" aria-hidden />
          </a>
        </div>
        <p className="text-xs text-muted-foreground mb-2">
          {t("importer.upload.csvFormatHint")}
        </p>
        <pre className="max-w-full overflow-x-auto rounded border bg-background p-2 text-xs">
          {CSV_FORMAT_EXAMPLE}
        </pre>
        <p className="text-xs text-muted-foreground mt-2">
          {t("importer.upload.aiProcessingHint")}
        </p>
      </div>
    </>
  );
}
