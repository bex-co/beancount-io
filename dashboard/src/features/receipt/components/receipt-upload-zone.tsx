import { useCallback, useState } from "react";
import { Upload, FileText, AlertCircle } from "lucide-react";
import { useHydrated } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { useTranslations } from "@/common/hooks/use-translations";
import { formatFileSize } from "@/common/lib/format/format-file-size";

interface ReceiptUploadZoneProps {
  onFileAccepted: (file: File) => void;
  isUploading: boolean;
}

const MAX_BYTES = 5 * 1024 * 1024; // 5MB
const ALLOWED_EXTENSIONS = ["pdf", "png", "jpg", "jpeg", "webp"];
const ACCEPT =
  ".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/jpg,image/webp";

export function ReceiptUploadZone({
  onFileAccepted,
  isUploading,
}: ReceiptUploadZoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const { t, i18n } = useTranslations();
  const hydrated = useHydrated();

  const validateAndSelect = useCallback(
    (file: File) => {
      setValidationError(null);

      if (file.size > MAX_BYTES) {
        setValidationError(t("receipt.upload.fileTooLarge"));
        return;
      }

      const ext = file.name.split(".").pop()?.toLowerCase();
      if (!ext || !ALLOWED_EXTENSIONS.includes(ext)) {
        setValidationError(t("receipt.upload.unsupportedType"));
        return;
      }

      if (file.size === 0) {
        setValidationError(t("receipt.upload.emptyFile"));
        return;
      }

      setSelectedFile(file);
      onFileAccepted(file);
    },
    [onFileAccepted, t],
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
      if (file) validateAndSelect(file);
    },
    [validateAndSelect],
  );

  const handleFileInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      // Take the file before clearing the input, which empties its list
      // (w4/129). Cleared, choosing the same path again after a refusal
      // sends a change, where Chrome would send none (w5/1313).
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) validateAndSelect(file);
    },
    [validateAndSelect],
  );

  const handleChooseFile = useCallback(() => {
    document.getElementById("receipt-file-input")?.click();
  }, []);

  return (
    <div className="space-y-4">
      <div
        className={`
          border border-dashed rounded-lg p-12 text-center transition-colors
          ${isDragging ? "border-primary bg-primary/5" : "border-border"}
          ${isUploading ? "opacity-50 pointer-events-none" : "cursor-pointer hover:border-primary/50"}
        `}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <input
          type="file"
          id="receipt-file-input"
          className="hidden"
          accept={ACCEPT}
          onChange={handleFileInput}
          disabled={isUploading || !hydrated}
        />

        {/* Server-rendered controls do nothing until their handlers attach;
            say so rather than swallow the first click (w4/266). */}
        <div
          className={hydrated ? "cursor-pointer" : "pointer-events-none"}
          aria-disabled={hydrated ? undefined : true}
          onClick={hydrated ? handleChooseFile : undefined}
        >
          {isUploading ? (
            <div className="space-y-4">
              <Upload className="w-12 h-12 mx-auto text-muted-foreground animate-pulse" />
              <h2 tabIndex={-1} className="text-sm text-muted-foreground">
                {t("receipt.upload.uploading")}
              </h2>
            </div>
          ) : selectedFile ? (
            <div className="space-y-4">
              <FileText className="w-12 h-12 mx-auto text-primary" />
              <div>
                <h2 tabIndex={-1} className="text-sm font-medium">
                  {selectedFile.name}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {formatFileSize(selectedFile.size, i18n.language, 1)}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!hydrated}
                onClick={(e) => {
                  e.stopPropagation();
                  handleChooseFile();
                }}
              >
                {t("receipt.upload.chooseDifferentFile")}
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <Upload className="w-12 h-12 mx-auto text-muted-foreground" />
              <div>
                <h2 tabIndex={-1} className="text-sm font-medium">
                  {t("receipt.upload.dragAndDrop")}
                </h2>
                <p className="text-xs text-muted-foreground mt-1">
                  {t("receipt.upload.supports")}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!hydrated}
                onClick={(e) => {
                  e.stopPropagation();
                  handleChooseFile();
                }}
              >
                {t("receipt.upload.chooseFile")}
              </Button>
            </div>
          )}
        </div>
      </div>

      {validationError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{validationError}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
