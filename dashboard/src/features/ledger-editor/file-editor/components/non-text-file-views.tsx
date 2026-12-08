import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { toast } from "sonner";
import { getDiffFileId } from "@/common/components/diff-viewer/diff-file-id";
import type { GetLedgerFileQuery } from "@/graphql/definitions";
import { Button } from "@/common/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/common/components/ui/dialog";
import {
  FileText,
  Calendar,
  HardDrive,
  GitCommit,
  Edit,
  Download,
  Trash2,
  EllipsisVertical,
  Lock,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/common/components/ui/dropdown-menu";
import { formatDateTime } from "@/common/lib/format";
import { formatFileSize } from "@/common/lib/format/format-file-size";
import { useHydrated } from "@/common/hooks/use-hydrated";
import {
  decodeBase64Bytes,
  getFileExtension,
  downloadFile,
  downloadableContent,
  getFilename,
} from "../../shared/lib/utils";
import LedgerFileBreadcrumb from "../../shared/components/ledger-file-breadcrumb";
import { FilePaneHeader } from "../../shared/components/files-workspace";
import { useTranslations } from "@/common/hooks/use-translations";
import { LedgerWritePermission } from "@/common/components/ledger-permission/write";
import { useIsMac } from "../hooks/use-platform";
import { imageMimeType } from "@/common/lib/image-mime-type";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { usePendingAction } from "@/common/hooks/use-pending-action";

export interface NonTextFileViewProps {
  filePath: string;
  fileContent: NonNullable<GetLedgerFileQuery["getLedgerFile"]>;
  /** Absent when the file cannot be deleted (the ledger's root main.bean). */
  onDelete?: () => void | Promise<void>;
}

interface FileMetadataBarProps {
  fileContent: NonNullable<GetLedgerFileQuery["getLedgerFile"]>;
}

interface FileActionButtonsProps {
  filename: string;
  fileContent: NonNullable<GetLedgerFileQuery["getLedgerFile"]>;
  onDownload: () => void;
  /** Absent when the file cannot be deleted (the ledger's root main.bean). */
  onDelete?: () => void | Promise<void>;
  canEdit?: boolean;
  onEdit?: () => void;
  /** Controls before the menu, in place of Edit (the open editor's Save). */
  actions?: ReactNode;
  /** Items above Download (the open editor's tools). */
  menuItems?: ReactNode;
  /** See Radix: an item that works in the editor hands focus to it. */
  onMenuCloseAutoFocus?: (event: Event) => void;
}

/**
 * File metadata bar component - displays file size, commit date, and the last
 * commit's SHA, linked to that commit in Version History
 */
export const FileMetadataBar = ({ fileContent }: FileMetadataBarProps) => {
  // The server renders in UTC and the browser in the reader's zone: name UTC
  // until hydration so both passes agree (React #418), then the reader's.
  const hydrated = useHydrated();
  const { i18n } = useTranslations();
  const date = formatDateTime(
    fileContent.lastCommitterDate,
    hydrated ? undefined : { timeZone: "UTC" },
  );
  return (
    <div className="flex min-w-0 items-center justify-end gap-3 sm:gap-4 text-xs text-muted-foreground tabular-nums">
      <div className="flex items-center gap-1">
        <HardDrive className="h-3 w-3 shrink-0" />
        <span className="truncate">
          {formatFileSize(fileContent.size, i18n.language)}
        </span>
      </div>
      {date && (
        <div className="flex items-center gap-1">
          <Calendar className="h-3 w-3 shrink-0" />
          <span className="truncate">{date}</span>
        </div>
      )}
      <div className="flex shrink-0 items-center gap-1 font-mono">
        <GitCommit className="h-3 w-3 shrink-0" />
        {fileContent.lastCommitSha ? (
          <LastCommitLink
            sha={fileContent.lastCommitSha}
            path={fileContent.path}
          />
        ) : (
          <span className="truncate" />
        )}
      </div>
    </div>
  );
};

/**
 * The commit that last changed the file, by its short hash: a link to that
 * commit in Version History, opened at the file's diff.
 */
function LastCommitLink({ sha, path }: { sha: string; path: string }) {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = useParams({ strict: false });
  const short = sha.substring(0, 8);
  if (!ledgerOwner || !ledgerName) {
    return <span className="truncate">{short}</span>;
  }
  const label = t("ledgerEditor.lastCommitLink", { sha: short });
  return (
    <Link
      to="/ledger/$ledgerOwner/$ledgerName/commit/$commitSha"
      params={{ ledgerOwner, ledgerName, commitSha: sha }}
      hash={getDiffFileId(path)}
      title={label}
      aria-label={label}
      className="truncate rounded-sm underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {short}
    </Link>
  );
}

/**
 * File action buttons component - displays Edit, Download, and Delete buttons
 */
export const FileActionButtons = ({
  filename,
  fileContent,
  onDownload,
  onDelete,
  canEdit = false,
  onEdit,
  actions,
  menuItems,
  onMenuCloseAutoFocus,
}: FileActionButtonsProps) => {
  const { t } = useTranslations();
  const isMac = useIsMac();
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const moreActionsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const deleteConfirmedRef = useRef(false);

  const handleDeleteClick = () => {
    deleteConfirmedRef.current = false;
    setIsDeleteDialogOpen(true);
  };

  // One delete per file owns the pending slot: a second confirmation
  // cannot prepare another identical request while it runs (w4/1090).
  const { run: runDelete, pending: deletePending } = usePendingAction();

  const handleConfirmDelete = () => {
    deleteConfirmedRef.current = true;
    setIsDeleteDialogOpen(false);
    void (async () => {
      let landed = false;
      const attempt = runDelete(async () => {
        try {
          if (onDelete) await onDelete();
          landed = true;
          return true;
        } catch {
          return undefined;
        }
      });
      if (attempt === null) return;
      await attempt;
      if (!landed) handleDeleteFailureFocus();
    })();
  };

  const handleDeleteFailureFocus = () => {
    // The delete reported its own failure and this file is still here:
    // give a reader whose focus was lost the actions back, not the top of
    // the page (w4/306). A deliberate move while waiting is kept.
    const active = document.activeElement;
    if (!active || active === document.body) {
      moreActionsTriggerRef.current?.focus();
    }
  };

  const handleCancelDelete = () => {
    setIsDeleteDialogOpen(false);
  };

  // Building the local file can fail in the browser. Say so; the file and
  // its enabled Download stay for another try (w4/987).
  const handleDownload = () => {
    try {
      onDownload();
    } catch {
      toast.error(t("ledgerEditor.fileDownloadFailed", { filename }));
    }
  };

  return (
    <>
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1 sm:gap-2">
          {actions}
          {canEdit && onEdit && (
            <LedgerWritePermission>
              <Button
                variant="default"
                size="sm"
                onClick={onEdit}
                className="flex items-center gap-2 pointer-coarse:min-h-11 pointer-coarse:px-4"
                // The shortcut hides at narrow widths; the name must not
                // depend on CSS breakpoints (w4/240).
                aria-label={t("common.edit")}
                aria-keyshortcuts={isMac ? "Meta+E" : "Control+E"}
              >
                <Edit aria-hidden="true" className="h-4 w-4" />
                <span>{t("common.edit")}</span>
                <span className="ml-auto text-xs tracking-widest text-primary-foreground hidden lg:inline pointer-coarse:hidden">
                  {isMac ? "⌘E" : "Ctrl+E"}
                </span>
              </Button>
            </LedgerWritePermission>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={moreActionsTriggerRef}
                variant="outline"
                size="sm"
                className="size-8 p-0 pointer-coarse:size-11"
              >
                <EllipsisVertical className="h-4 w-4" />
                <span className="sr-only">{t("common.moreActions")}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onCloseAutoFocus={onMenuCloseAutoFocus}
            >
              {menuItems}
              <DropdownMenuItem
                onClick={handleDownload}
                disabled={downloadableContent(fileContent) === null}
              >
                <Download className="h-4 w-4" />
                {t("common.download")}
              </DropdownMenuItem>
              <LedgerWritePermission>
                <DropdownMenuSeparator />
                {onDelete ? (
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={handleDeleteClick}
                    disabled={deletePending}
                  >
                    <Trash2 className="h-4 w-4" />
                    {t("common.delete")}
                  </DropdownMenuItem>
                ) : (
                  // The server always refuses; say why instead of offering it.
                  <DropdownMenuItem disabled className="items-start">
                    <Lock className="mt-0.5 h-4 w-4" />
                    <span className="flex flex-col">
                      <span>{t("common.delete")}</span>
                      <span className="text-xs text-muted-foreground">
                        {t("ledgerEditor.rootFileCannotBeDeleted", {
                          filename,
                        })}
                      </span>
                    </span>
                  </DropdownMenuItem>
                )}
              </LedgerWritePermission>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Delete Confirmation Dialog */}
      <Dialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <DialogContent
          className="sm:max-w-md"
          onCloseAutoFocus={(event) => {
            if (deleteConfirmedRef.current) {
              deleteConfirmedRef.current = false;
              // A confirmed delete owns navigation: once it has left this
              // page, the new route keeps its focus. While it is still
              // pending the actions stay usable (w4/306).
              event.preventDefault();
              moreActionsTriggerRef.current?.focus();
              return;
            }
            restoreFocusOnDialogClose(event, moreActionsTriggerRef.current);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("ledgerEditor.deleteFileTitle")}</DialogTitle>
            <DialogDescription className="wrap-break-word">
              {t("ledgerEditor.deleteFileConfirmation", {
                filename,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button
              variant="outline"
              onClick={handleCancelDelete}
              className="w-full sm:w-auto"
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmDelete}
              disabled={deletePending}
              className="w-full sm:w-auto"
            >
              {t("common.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

/**
 * Image file view component - displays image files
 */
export const ImageFileView = ({
  filePath,
  fileContent,
  onDelete,
}: NonTextFileViewProps) => {
  const { t } = useTranslations();
  const filename = getFilename(filePath);

  const handleDownloadClick = () => {
    const content = downloadableContent(fileContent);
    if (content === null) return;
    downloadFile(filename, content);
  };

  const [failedImage, setFailedImage] = useState<string | null>(null);

  const renderImageContent = () => {
    if (!fileContent.content) {
      return (
        <div className="flex items-center justify-center py-8">
          <div className="text-center">
            <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground">
              {t("ledgerEditor.fileContentEmpty")}
            </p>
          </div>
        </div>
      );
    }

    // The MIME type, not the bare extension: `image/svg` is not a type, so
    // an SVG never decoded (w4/258). A failed decode shows the fallback
    // rather than a broken image; a different file gets a fresh attempt.
    const imageData = `data:${imageMimeType(filename) ?? "application/octet-stream"};base64,${fileContent.content}`;
    if (failedImage === imageData) {
      return (
        <div className="flex items-center justify-center py-8">
          <div className="text-center">
            <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground">
              {t("ledgerEditor.unableToDisplayImage")}
            </p>
          </div>
        </div>
      );
    }
    return (
      <div className="flex justify-center p-2">
        <img
          src={imageData}
          alt={filename}
          onError={() => setFailedImage(imageData)}
          className="max-w-full max-h-64 sm:max-h-96 object-contain rounded-lg border"
        />
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FilePaneHeader
        title={
          <LedgerFileBreadcrumb type="file" path={filePath} icon={false} />
        }
        actions={
          <FileActionButtons
            filename={filename}
            fileContent={fileContent}
            onDownload={handleDownloadClick}
            onDelete={onDelete}
            canEdit={false}
          />
        }
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
        {renderImageContent()}
      </div>
      <div className="shrink-0 border-t px-3 py-2">
        <FileMetadataBar fileContent={fileContent} />
      </div>
    </div>
  );
};

const PDF_FRAME_CLASS = "min-h-[24rem] w-full flex-1 rounded-md border";

/**
 * The PDF in a frame loaded from an object URL. Chromium does not load a
 * frame from a URL over 2 MiB, so the old `data:` URL left a PDF over about
 * 1.5 MB as an empty frame at about:blank#blocked (w5/1281).
 *
 * The URL is made after mount, never while rendering: the server renders this
 * view too, where a URL would leak and differ from the browser's. It follows
 * the content string, so a refetch with the same bytes keeps the reader's
 * page; it is revoked when the content changes or the view unmounts.
 *
 * The type is always application/pdf, never taken from the file's name or
 * bytes: a `blob:` URL has the app's origin, and HTML bytes in a text/html
 * blob would run as one of its pages.
 */
function PdfPreview({ content, title }: { content: string; title: string }) {
  const { t } = useTranslations();
  const [preview, setPreview] = useState<{
    content: string;
    url: string | null;
  } | null>(null);

  useEffect(() => {
    let url: string | null = null;
    try {
      const blob = new Blob([decodeBase64Bytes(content)], {
        type: "application/pdf",
      });
      url = URL.createObjectURL(blob);
    } catch {
      url = null;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the object URL exists only in the browser and is released in this effect's cleanup
    setPreview({ content, url });
    return () => {
      if (url !== null) URL.revokeObjectURL(url);
    };
  }, [content]);

  if (preview?.content !== content) {
    // The frame's own box until its URL is ready, so the page does not jump.
    return <div aria-hidden="true" className={PDF_FRAME_CLASS} />;
  }
  if (preview.url === null) {
    return (
      <div className="flex items-center justify-center py-8">
        <div className="text-center">
          <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <p className="text-muted-foreground">
            {t("ledgerEditor.unsupportedPreview")}
          </p>
        </div>
      </div>
    );
  }
  return <iframe src={preview.url} title={title} className={PDF_FRAME_CLASS} />;
}

/**
 * PDF file view component - displays PDF files
 */
export const PDFFileView = ({
  filePath,
  fileContent,
  onDelete,
}: NonTextFileViewProps) => {
  const { t } = useTranslations();
  const filename = getFilename(filePath);

  const handleDownloadClick = () => {
    const content = downloadableContent(fileContent);
    if (content === null) return;
    downloadFile(filename, content);
  };

  const renderPDFContent = () => {
    if (!fileContent.content) {
      return (
        <div className="flex items-center justify-center py-8">
          <div className="text-center">
            <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground">
              {t("ledgerEditor.fileContentEmpty")}
            </p>
          </div>
        </div>
      );
    }

    return <PdfPreview content={fileContent.content} title={filename} />;
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FilePaneHeader
        title={
          <LedgerFileBreadcrumb type="file" path={filePath} icon={false} />
        }
        actions={
          <FileActionButtons
            filename={filename}
            fileContent={fileContent}
            onDownload={handleDownloadClick}
            onDelete={onDelete}
            canEdit={false}
          />
        }
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
        {renderPDFContent()}
      </div>
      <div className="shrink-0 border-t px-3 py-2">
        <FileMetadataBar fileContent={fileContent} />
      </div>
    </div>
  );
};

/**
 * Unknown file view component - displays unsupported file types
 */
export const UnknownFileView = ({
  filePath,
  fileContent,
  onDelete,
  reason,
}: NonTextFileViewProps & {
  /** A known text type whose bytes are not UTF-8 (w4/276). */
  reason?: "notUtf8";
}) => {
  const filename = getFilename(filePath);
  const { t } = useTranslations();

  const handleDownloadClick = () => {
    const content = downloadableContent(fileContent);
    if (content === null) return;
    downloadFile(filename, content);
  };

  const renderUnknownContent = () => {
    const ext = getFileExtension(filename);
    return (
      <div className="flex items-center justify-center py-8">
        <div className="text-center">
          <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
          <p className="text-muted-foreground mb-2">
            {t("ledgerEditor.unsupportedFileFormat")}
          </p>
          <p className="text-sm text-muted-foreground">
            {reason === "notUtf8"
              ? t("ledgerEditor.notUtf8Text")
              : ext
                ? t("ledgerEditor.unsupportedPreviewWithType", { type: ext })
                : t("ledgerEditor.unsupportedPreview")}
          </p>
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FilePaneHeader
        title={
          <LedgerFileBreadcrumb type="file" path={filePath} icon={false} />
        }
        actions={
          <FileActionButtons
            filename={filename}
            fileContent={fileContent}
            onDownload={handleDownloadClick}
            onDelete={onDelete}
            canEdit={false}
          />
        }
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
        {renderUnknownContent()}
      </div>
      <div className="shrink-0 border-t px-3 py-2">
        <FileMetadataBar fileContent={fileContent} />
      </div>
    </div>
  );
};
