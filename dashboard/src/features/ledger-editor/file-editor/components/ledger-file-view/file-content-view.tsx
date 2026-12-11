import type { FileError } from "./text-editor-utils";
import { useMemo } from "react";
import type { GetLedgerFileQuery } from "@/graphql/definitions";
import {
  ImageFileView,
  PDFFileView,
  UnknownFileView,
} from "../non-text-file-views";
import {
  getFilename,
  getFileType,
  isPreviewableTextContent,
} from "../../../shared/lib/utils";
import { TextFileView } from "./text-file-view";
import { isStrictUtf8 } from "@/common/lib/utils/encode";
import type { BeancountSuggestions } from "@/common/lib/editor/monaco-beancount-completion";
import type { FileWriteCheck } from "../../../shared/lib/file-write";

type FileRevision = NonNullable<GetLedgerFileQuery["getLedgerFile"]>;
// The backend caps explicit whole-file writes at this decoded byte count.
const MAX_EDIT_BYTES = 1024 * 1024;

export interface FileContentViewProps {
  filePath: string;
  fileContent: FileRevision;
  /** Saves `content` against `base`, and answers the revision it made. */
  onSave: (
    content: string,
    base: FileRevision,
  ) => Promise<FileRevision | undefined>;
  /** Reads the current revision for Load latest or for save verification. */
  onLoadLatest?: (check?: FileWriteCheck) => Promise<FileRevision | undefined>;
  /** Creates the file again with `content` once it was deleted elsewhere. */
  onSaveAsNew?: (
    content: string,
    base: FileRevision,
  ) => Promise<FileRevision | undefined>;
  /** The file's read found it deleted elsewhere while a draft was open. */
  deleted?: boolean;
  /** Absent when the file cannot be deleted (the ledger's root main.bean). */
  onDelete?: () => void | Promise<void>;
  isEditMode?: boolean;
  lineNumber?: number;
  errors?: FileError[];
  /** Names to complete in a Beancount file. */
  suggestions?: BeancountSuggestions;
  onEnterEditMode: () => void;
  onExitEditMode: () => void;
}

/**
 * File content view component - coordinator component that determines file type
 * and delegates to appropriate view component
 * - Images, PDFs and unknown binary files → view-only components
 * - Known text files → TextFileView with edit capability
 * - Small unknown UTF-8 files → read-only TextFileView
 */
export function FileContentView({
  filePath,
  fileContent,
  onSave,
  onLoadLatest,
  onSaveAsNew,
  deleted,
  onDelete,
  isEditMode: isEditModeInput,
  lineNumber,
  errors,
  suggestions,
  onEnterEditMode,
  onExitEditMode,
}: FileContentViewProps) {
  const filename = getFilename(filePath);

  // Determine file type based on filename
  const fileType = getFileType(filename);
  const isUnknownText = useMemo(
    () =>
      fileType === "unknown" &&
      isPreviewableTextContent(fileContent.content, fileContent.size),
    [fileType, fileContent.content, fileContent.size],
  );

  // A known text type is only editable when its bytes really are UTF-8;
  // otherwise saving would replace them with U+FFFD (w4/276).
  const decodableText = useMemo(
    () => fileType !== "text" || isStrictUtf8(fileContent.content),
    [fileType, fileContent.content],
  );

  // Delegate to appropriate view component based on file type
  if (fileType === "image") {
    return (
      <ImageFileView
        filePath={filePath}
        fileContent={fileContent}
        onDelete={onDelete}
      />
    );
  }

  if (fileType === "pdf") {
    return (
      <PDFFileView
        filePath={filePath}
        fileContent={fileContent}
        onDelete={onDelete}
      />
    );
  }

  if (!decodableText) {
    return (
      <UnknownFileView
        filePath={filePath}
        fileContent={fileContent}
        onDelete={onDelete}
        reason="notUtf8"
      />
    );
  }

  if (fileType === "unknown" && !isUnknownText) {
    return (
      <UnknownFileView
        filePath={filePath}
        fileContent={fileContent}
        onDelete={onDelete}
      />
    );
  }

  // Content-sniffed text is preview-only, even for writers or edit-mode URLs.
  return (
    <TextFileView
      filePath={filePath}
      fileContent={fileContent}
      onSave={onSave}
      onLoadLatest={onLoadLatest}
      onSaveAsNew={onSaveAsNew}
      deleted={deleted}
      onDelete={onDelete}
      isEditMode={isEditModeInput}
      readOnly={isUnknownText}
      overEditLimit={fileType === "text" && fileContent.size > MAX_EDIT_BYTES}
      lineNumber={lineNumber}
      errors={errors}
      suggestions={suggestions}
      onEnterEditMode={onEnterEditMode}
      onExitEditMode={onExitEditMode}
    />
  );
}
