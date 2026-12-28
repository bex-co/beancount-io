import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useState, useRef, useId, useMemo, useEffect } from "react";
import type { DragEvent } from "react";
import {
  Link,
  useHydrated,
  useParams,
  useNavigate,
} from "@tanstack/react-router";
import { useApolloClient, useMutation } from "@apollo/client/react";
import { useLedgerWriteRefresh } from "@/common/hooks/use-apollo-cache";
import { useWriteOutcome } from "@/common/hooks/use-write-outcome";
import { useRefreshDirectory } from "@/features/ledger-editor/shared/hooks/use-refresh-directory";
import { useMediaQuery } from "@/common/hooks/use-media-query";
import { Button } from "@/common/components/ui/button";
import { Input } from "@/common/components/ui/input";
import { Label } from "@/common/components/ui/label";
import { CreateLedgerFileDocument } from "@/graphql/definitions";

import { Upload, X, FileText, AlertCircle, FolderOpen } from "lucide-react";
import type {
  CreateLedgerFileMutation,
  CreateLedgerFileMutationVariables,
} from "@/graphql/definitions";
import { cn } from "@/common/lib/utils/utils";
import { createLedgerId } from "@/common/lib/utils/encode";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { toast } from "sonner";
import { useLedgerPermission } from "@/common/hooks/use-ledger-permission";
import { WriteAccessRequired } from "@/features/ledger-editor/shared/components/write-access-required";
import { FolderNamesStatus } from "@/features/ledger-editor/shared/components/folder-names-status";
import { LedgerFileLoadWarning } from "../shared/components/ledger-file-load-warning";
import {
  FilePaneHeader,
  FilesWorkspace,
} from "../shared/components/files-workspace";
import { useFolderNames } from "@/features/ledger-editor/shared/hooks/use-folder-names";
import { useHasUnsavedFiles } from "@/features/ledger-editor/shared/hooks/use-file-drafts";
import { formatFileSize } from "@/common/lib/format/format-file-size";
import {
  filePathIssue,
  filePathIssueMessage,
  filePathRefusalMessage,
} from "../shared/lib/file-path-issue";
import { FileWriteUnconfirmedError } from "../shared/lib/file-write";
import { FileNameTakenError } from "../shared/lib/find-created-file";
import {
  existingNameFor,
  portableTwinOf,
} from "../shared/lib/portable-path-key";
import { recoverUploadedFile } from "./recover-uploaded-file";

// Maximum file size allowed (1MB)
const MAX_FILE_SIZE = 1024 * 1024; // 1MB in bytes

/** Stage `chosen`, a re-picked name replacing its earlier entry in place. */
function stageFiles(staged: File[], chosen: File[]): File[] {
  const incoming = new Map(chosen.map((file) => [file.name, file]));
  const replaced = staged.map((file) => incoming.get(file.name) ?? file);
  const stagedNames = new Set(staged.map((file) => file.name));
  return [
    ...replaced,
    ...[...incoming.values()].filter((file) => !stagedNames.has(file.name)),
  ];
}

/**
 * Upload Files Page Component - GitHub-style file upload interface
 */
const UploadFilesPage = () => {
  const params = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/files/upload/$branch/$",
  });
  const { ledgerOwner, ledgerName } = params;
  // The wildcard parameter captures the directory path after /upload/{branch}/
  // TanStack Router uses "_splat" as the key for splat parameters
  const dirPath = params._splat || "";

  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const scope = `${ledgerId}\0${dirPath}`;
  const navigate = useNavigate();
  const { t, i18n } = useTranslations();
  const client = useApolloClient();
  const phone = useMediaQuery("(max-width: 639px)");
  const formatError = useErrorMessage();
  // False for anonymous readers and while permissions are unresolved.
  const { canWrite } = useLedgerPermission();

  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [skippedFolders, setSkippedFolders] = useState<string[]>([]);
  const [commitMessage, setCommitMessage] = useState("");
  // Chosen files or a typed message keep the page when the session ends
  // (w5/1441). The Files workspace already says so above any file's draft.
  const keepsInput = selectedFiles.length > 0 || commitMessage.trim() !== "";
  const hasUnsavedFiles = useHasUnsavedFiles(ledgerId);
  const [isUploading, setIsUploadingState] = useState(false);
  // Synchronous twin of isUploading: a drop can land before React renders
  // the busy state. While a batch is in flight no new file is staged — the
  // success path leaves with exactly that batch (w4/259).
  const uploadingRef = useRef(false);
  // Leaving this page or its folder ends the upload journey, so an older
  // batch's late completion cannot take the reader away from where they went
  // (w4/305). Its writes still land.
  const journeyRef = useRef(0);
  useEffect(
    () => () => {
      journeyRef.current += 1;
    },
    [ledgerId, dirPath],
  );
  const setIsUploading = (busy: boolean) => {
    uploadingRef.current = busy;
    setIsUploadingState(busy);
  };
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // A server-rendered chooser does nothing until hydration attaches its
  // handler, and an early click is not replayed, so it waits (w4/1096).
  const hydrated = useHydrated();
  const uploadSizeLimitId = useId();
  const uploadClashId = useId();
  const uploadPortableId = useId();
  const uploadUnsafePathId = useId();
  const folderCheckId = useId();
  /**
   * Where the last upload stopped, and what it had already written. `reason`
   * is null while the file may have been written all the same.
   */
  const [uploadFailure, setUploadFailure] = useState<{
    fileName: string;
    reason: string | null;
    uploaded: string[];
  } | null>(null);
  // The files whose upload is still open: written with the answer lost, or
  // yet to land (w23-routine/558).
  const [unconfirmed, setUnconfirmed] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [uploadWarning, setUploadWarning] = useState<{
    scope: string;
    paths: string[];
  } | null>(null);
  const notLoaded = uploadWarning?.scope === scope ? uploadWarning.paths : [];

  // The folder's names: Gitea refuses to create a path that already exists.
  const folder = useFolderNames(ledgerId, dirPath);
  // Each staged file's clash: the same name, or a letter-case or Unicode
  // twin the server would refuse (w2/113). The name of an open upload can be
  // listed because that upload landed: the next one finds out.
  const clashes = useMemo(
    () =>
      new Map(
        selectedFiles.map((file) => {
          const existing = existingNameFor(file.name, folder.names ?? []);
          const mayBeOurs =
            existing === file.name && unconfirmed.has(`${scope}\0${file.name}`);
          return [file, mayBeOurs ? null : existing];
        }),
      ),
    [selectedFiles, folder.names, unconfirmed, scope],
  );

  const refreshDirectory = useRefreshDirectory(ledgerId, dirPath);
  const refreshAfterWrite = useLedgerWriteRefresh();
  const writeOutcome = useWriteOutcome(ledgerId);
  const [createFileMutation] = useMutation<
    CreateLedgerFileMutation,
    CreateLedgerFileMutationVariables
  >(CreateLedgerFileDocument);

  const hasOversizedFiles = selectedFiles.some(
    (file) => file.size > MAX_FILE_SIZE,
  );
  const hasExistingFiles = selectedFiles.some(
    (file) => clashes.get(file) != null,
  );
  const pathIssues = selectedFiles.map((file) =>
    filePathIssue(dirPath ? `${dirPath}/${file.name}` : file.name),
  );
  const hasNonPortableFiles = pathIssues.includes("portable");
  const hasUnsafePaths = pathIssues.some(
    (issue) => issue !== null && issue !== "portable",
  );
  // Until the folder's names arrive, any chosen file might clash.
  const awaitsFolderCheck = selectedFiles.length > 0 && folder.names === null;
  const folderCheckShown = Boolean(folder.failure) || awaitsFolderCheck;

  // This also guards the handler before any file is read or sent.
  const isUploadDisabled =
    !canWrite ||
    selectedFiles.length === 0 ||
    isUploading ||
    hasOversizedFiles ||
    hasExistingFiles ||
    hasNonPortableFiles ||
    hasUnsafePaths ||
    awaitsFolderCheck;

  const treeDestination = {
    to: "/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$" as const,
    params: { ledgerOwner, ledgerName, branch: "main", _splat: dirPath },
  };
  const navigateToTree = () => {
    void navigate(treeDestination);
  };

  /**
   * Convert File to base64 string
   */
  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const base64 = reader.result as string;
        // Remove data:*/*;base64, prefix if present
        const base64Content = base64.slice(base64.indexOf(",") + 1);
        resolve(base64Content);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  };

  /** Notes whether the upload of the file with this key is still open. */
  const markUnconfirmed = (key: string, open: boolean) =>
    setUnconfirmed((keys) => {
      const next = new Set(keys);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });

  const failureText = (fileName: string, reason: string | null) =>
    reason === null
      ? t("ledgerEditor.fileSaveUnconfirmed", { filename: fileName })
      : t("ledgerEditor.uploadStoppedAt", { fileName, reason });

  /**
   * Handle file upload - create files one by one
   */
  const handleUpload = async () => {
    // Fail closed: a permission change while files are staged must stop the
    // write here too, without discarding the selection.
    if (isUploadDisabled || uploadingRef.current) return;

    setIsUploading(true);
    setUploadFailure(null);
    const journey = journeyRef.current;
    const batch = selectedFiles;
    const message = commitMessage.trim() || `Upload ${batch.length} file(s)`;
    const uploaded: string[] = [];
    const warnings = new Set(notLoaded);
    const before = writeOutcome.snapshot();

    // One commit per file, in order. Each created file leaves the staged list
    // at once, so a failure leaves exactly what a retry still has to send.
    for (const file of batch) {
      const fullPath = dirPath ? `${dirPath}/${file.name}` : file.name;
      const key = `${scope}\0${file.name}`;
      let reading = true;
      try {
        const content = await fileToBase64(file);
        reading = false;
        const sentAt = Date.now();
        const paths = await createFileMutation({
          variables: {
            ledgerId: ledgerId,
            path: fullPath,
            content: content,
            message: `${message} - ${file.name}`,
          },
        }).then(
          (result) => result?.data?.createLedgerFile?.notLoaded,
          (error: unknown) =>
            recoverUploadedFile({
              client,
              ledgerId,
              path: fullPath,
              content,
              sentAt,
              earlierOpen: unconfirmed.has(key),
              error,
            }),
        );
        if (paths?.length && journey === journeyRef.current) {
          paths.forEach((path) => warnings.add(path));
          setUploadWarning({ scope, paths: [...warnings] });
        }
      } catch (error) {
        const twin = portableTwinOf(error);
        const open = error instanceof FileWriteUnconfirmedError;
        const taken = error instanceof FileNameTakenError;
        if (open || taken) markUnconfirmed(key, open);
        const failure = {
          fileName: file.name,
          reason: open
            ? null
            : reading
              ? t("ledgerEditor.uploadFileUnreadable")
              : taken
                ? t("ledgerEditor.fileAlreadyExists")
                : twin
                  ? t("ledgerEditor.fileExistsAs", { name: twin })
                  : (filePathRefusalMessage(error, t) ?? formatError(error)),
          uploaded,
        };
        // An ended session keeps the files still to send, and the notice
        // above says why; it is not a failure of the upload's own.
        const signedOut = isDraftSessionError(error);
        if (!signedOut) setUploadFailure(failure);
        // Files already written must count for the existing-name check, and
        // for every page that reads the ledger (w5/1230).
        if (uploaded.length > 0) {
          refreshAfterWrite();
          void refreshDirectory();
          await writeOutcome.report(before);
        }
        // The page says it under its files; a toast, only once it is closed.
        if (!signedOut && journey !== journeyRef.current) {
          toast.error(failureText(failure.fileName, failure.reason));
        }
        setIsUploading(false);
        return;
      }
      uploaded.push(file.name);
      markUnconfirmed(key, false);
      setSelectedFiles((prev) => prev.filter((staged) => staged !== file));
    }

    // Once for the batch, after every write: each file is a commit, and Out
    // of date takes them as the reader's own (w5/1230). A failed folder read
    // is not a failed upload.
    refreshAfterWrite();
    await Promise.all([refreshDirectory(), writeOutcome.report(before)]);
    setIsUploading(false);
    if (journey === journeyRef.current && warnings.size === 0) navigateToTree();
  };

  /**
   * Handle file selection from input
   */
  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    // Snapshot before the reset below. `event.target.files` is a live
    // FileList, and clearing the input empties that same object, so reading it
    // inside the state updater let React run the read after the reset and the
    // selection disappeared.
    const chosen = event.target.files ? Array.from(event.target.files) : [];
    // Allow selecting the same path again after remove/cancel.
    event.target.value = "";
    if (chosen.length > 0 && !uploadingRef.current) {
      setSkippedFolders([]);
      setSelectedFiles((prev) => stageFiles(prev, chosen));
    }
  };

  /**
   * Handle drag over event
   */
  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (uploadingRef.current) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
      return;
    }
    setIsDragging(true);
  };

  /**
   * Handle drag leave event
   */
  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  /**
   * Handle file drop
   */
  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (uploadingRef.current) return;

    // Read the items during the drop. A folder can also appear in files, so
    // check the entry before staging any corresponding File.
    const { items, files } = e.dataTransfer;
    const fileItems = Array.from(items ?? []).filter(
      (item) => item.kind === "file",
    );
    const folders = new Set<string>();
    const dropped = fileItems.length
      ? fileItems.flatMap((item) => {
          const entry = item.webkitGetAsEntry?.();
          if (entry?.isDirectory) {
            folders.add(entry.name);
            return [];
          }
          const file = item.getAsFile();
          return file ? [file] : [];
        })
      : Array.from(files ?? []);

    setSkippedFolders([...folders]);
    if (dropped.length > 0) {
      setSelectedFiles((prev) => stageFiles(prev, dropped));
    }
  };

  /**
   * Trigger file input click
   */
  const handleChooseFiles = () => {
    fileInputRef.current?.click();
  };

  /**
   * Remove a selected file
   */
  const handleRemoveFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  // A reader who cannot write never gets the picker. Someone who loses access
  // with files staged keeps the selection — the guards above stop the write.
  if (!canWrite && selectedFiles.length === 0 && notLoaded.length === 0) {
    return (
      <FilesWorkspace
        ledgerId={ledgerId}
        currentPath={dirPath}
        currentType="dir"
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <FilePaneHeader title={t("ledgerEditor.uploadFiles")} />
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <WriteAccessRequired
              ledgerOwner={ledgerOwner}
              ledgerName={ledgerName}
              dirPath={dirPath}
            />
          </div>
        </div>
      </FilesWorkspace>
    );
  }

  const uploadButton = (className: string) => (
    <Button
      // Leads only once it can be used; until then choosing does.
      variant={isUploadDisabled && !isUploading ? "outline" : "default"}
      size="sm"
      onClick={handleUpload}
      disabled={isUploadDisabled}
      aria-describedby={
        [
          hasOversizedFiles && uploadSizeLimitId,
          hasExistingFiles && uploadClashId,
          hasNonPortableFiles && uploadPortableId,
          hasUnsafePaths && uploadUnsafePathId,
          folderCheckShown && folderCheckId,
        ]
          .filter(Boolean)
          .join(" ") || undefined
      }
      className={cn("gap-1.5 pointer-coarse:min-h-11", className)}
    >
      <Upload aria-hidden="true" className="h-4 w-4" />
      <span>
        {isUploading
          ? t("ledgerEditor.uploading")
          : t("ledgerEditor.uploadFiles")}
      </span>
    </Button>
  );

  return (
    <FilesWorkspace ledgerId={ledgerId} currentPath={dirPath} currentType="dir">
      {/* Chosen files are the draft; the message travels with them. A batch
          in flight keeps uploading when the reader moves on (w4/305). */}
      <PageDraftGuard dirty={selectedFiles.length > 0 && !isUploading} />
      <div className="flex min-h-0 flex-1 flex-col">
        {/* The upload is the pane's action, beside Cancel, as Create File's
            and Save are; the tree marks the folder the files go in. */}
        <FilePaneHeader
          title={t("ledgerEditor.uploadFiles")}
          folder={dirPath}
          // Its actions end where the form below does, not across the page.
          className="lg:pe-[max(0.75rem,calc(100%-63rem))]"
          actions={
            <>
              <Button
                asChild
                variant="ghost"
                size="sm"
                className="pointer-coarse:min-h-11"
              >
                <Link {...treeDestination} disabled={isUploading}>
                  {notLoaded.length
                    ? t("common.relatedLinks.files")
                    : t("common.cancel")}
                </Link>
              </Button>
              {!phone && uploadButton("pointer-coarse:px-4")}
            </>
          }
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          {/* A readable column: a form as wide as a desktop is hard to scan. */}
          <div className="flex max-w-5xl flex-col gap-4 p-3 sm:p-4">
            {/* The folder the files go in; without the tree beside it, the
                title row says it. */}
            <div className="hidden min-w-0 items-center gap-2 text-sm text-muted-foreground lg:flex">
              <FolderOpen aria-hidden="true" className="size-4 shrink-0" />
              <span dir="auto" className="min-w-0 truncate">
                {[ledgerName, ...dirPath.split("/").filter(Boolean)].join(
                  " / ",
                )}
              </span>
            </div>

            <LedgerFileLoadWarning paths={notLoaded} />
            {keepsInput && !hasUnsavedFiles && <DraftSessionNotice />}
            {/* Drag and drop area */}
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={cn(
                "relative rounded-lg border-2 border-dashed p-6 transition-colors sm:p-10",
                isDragging
                  ? "border-primary bg-primary/5"
                  : "border-muted-foreground/40 hover:border-primary/50",
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                onChange={handleFileSelect}
                disabled={!hydrated}
                className="hidden"
              />

              <div className="flex flex-col items-center justify-center gap-4 text-center">
                <Upload
                  aria-hidden="true"
                  className="h-10 w-10 text-muted-foreground"
                />
                <div className="space-y-2">
                  {/* Touch has nothing to drag; it only chooses. */}
                  <p className="text-base text-muted-foreground pointer-coarse:hidden">
                    {t("ledgerEditor.dragFilesHere")}
                  </p>

                  <p className="text-base text-muted-foreground md:text-sm pointer-coarse:hidden">
                    {t("ledgerEditor.or")}
                  </p>
                  <Button
                    variant={selectedFiles.length > 0 ? "outline" : "default"}
                    size="sm"
                    onClick={handleChooseFiles}
                    disabled={isUploading || !hydrated}
                    className="pointer-coarse:min-h-11 pointer-coarse:px-4"
                  >
                    {t("ledgerEditor.chooseYourFiles")}
                  </Button>
                  <p className="text-base text-muted-foreground md:text-sm">
                    {t("ledgerEditor.maximumFileSize")}
                  </p>
                </div>
              </div>
              <div role="status">
                {skippedFolders.length > 0 && (
                  <ul className="mt-4 space-y-1 text-sm text-destructive wrap-break-word">
                    {skippedFolders.map((name) => (
                      <li key={name}>
                        {t("ledgerEditor.uploadFolderSkipped", { name })}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* Selected files list */}
            {selectedFiles.length > 0 && (
              <div className="space-y-2">
                <h2 className="text-base font-medium md:text-sm">
                  {t("ledgerEditor.selectedFiles", {
                    count: selectedFiles.length,
                  })}
                </h2>
                <div className="overflow-hidden rounded-lg border divide-y">
                  {selectedFiles.map((file, index) => {
                    const isOversized = file.size > MAX_FILE_SIZE;
                    const existing = clashes.get(file) ?? null;
                    const exists = existing !== null;
                    const pathIssue = pathIssues[index];
                    return (
                      <div
                        key={file.name}
                        className={cn(
                          "flex items-center justify-between gap-2 py-2 ps-3 pe-1.5",
                          isOversized || exists || pathIssue
                            ? "bg-destructive/5"
                            : "hover:bg-muted/50",
                        )}
                      >
                        {/* What is wrong with a file goes under its name
                            where both do not fit on one line. */}
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
                          <span className="flex max-w-full min-w-0 items-center gap-2">
                            <FileText
                              aria-hidden="true"
                              className="h-4 w-4 text-muted-foreground shrink-0"
                            />
                            <span
                              dir="auto"
                              className="min-w-0 truncate text-base md:text-sm"
                            >
                              {file.name}
                            </span>
                            <span className="text-xs text-muted-foreground shrink-0">
                              ({formatFileSize(file.size, i18n.language, 1)})
                            </span>
                          </span>
                          {isOversized && (
                            <div className="flex items-center gap-1 text-destructive">
                              <AlertCircle className="h-4 w-4" />
                              <span className="text-sm font-medium">
                                {t("ledgerEditor.exceedsFileSizeLimit")}
                              </span>
                            </div>
                          )}
                          {pathIssue && (
                            <div className="flex items-center gap-1 text-destructive">
                              <AlertCircle
                                aria-hidden="true"
                                className="h-4 w-4 shrink-0"
                              />
                              <span className="text-sm font-medium">
                                {filePathIssueMessage(pathIssue, t)}
                              </span>
                            </div>
                          )}
                          {exists && (
                            <div className="flex items-center gap-1 text-destructive">
                              <AlertCircle className="h-4 w-4" />
                              <span className="text-sm font-medium">
                                {existing === file.name
                                  ? t("ledgerEditor.fileAlreadyExists")
                                  : t("ledgerEditor.fileExistsAs", {
                                      name: existing,
                                    })}
                              </span>
                            </div>
                          )}
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleRemoveFile(index)}
                          disabled={isUploading}
                          className="size-8 shrink-0 px-0 text-muted-foreground hover:text-foreground pointer-coarse:size-11"
                          aria-label={t("ledgerEditor.removeSelectedFile", {
                            fileName: file.name,
                          })}
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* What stands in the way, under the files it is about. */}
            <div role="status" className="space-y-2 empty:-mt-4">
              {hasOversizedFiles && (
                <p
                  id={uploadSizeLimitId}
                  className="text-base text-destructive md:text-sm"
                >
                  {t("ledgerEditor.removeOversizedFiles")}
                </p>
              )}
              {hasExistingFiles && (
                <p
                  id={uploadClashId}
                  className="text-base text-destructive md:text-sm"
                >
                  {t("ledgerEditor.removeExistingFiles")}
                </p>
              )}
              {hasNonPortableFiles && (
                <p
                  id={uploadPortableId}
                  className="text-base text-destructive md:text-sm"
                >
                  {t("ledgerEditor.removeNonPortableFiles")}
                </p>
              )}
              {hasUnsafePaths && (
                <p
                  id={uploadUnsafePathId}
                  className="text-base text-destructive md:text-sm"
                >
                  {t("ledgerEditor.removeUnsafePathFiles")}
                </p>
              )}
              {uploadFailure && (
                <div
                  role="alert"
                  className="text-base text-destructive md:text-sm"
                >
                  <p>
                    {failureText(uploadFailure.fileName, uploadFailure.reason)}
                  </p>
                  {uploadFailure.uploaded.length > 0 && (
                    <p>
                      {t("ledgerEditor.uploadedBeforeFailure", {
                        files: uploadFailure.uploaded.join(", "),
                      })}
                    </p>
                  )}
                </div>
              )}
              <FolderNamesStatus
                id={folderCheckId}
                checking={awaitsFolderCheck}
                failure={folder.failure}
                retrying={folder.retrying}
                onRetry={folder.retry}
              />
            </div>

            {/* Commit message input */}
            <div className="space-y-2">
              <Label htmlFor="commit-message" className="text-base md:text-sm">
                {t("ledgerEditor.commitMessage")}
              </Label>
              <Input
                id="commit-message"
                type="text"
                placeholder={t("ledgerEditor.addFilesViaUpload")}
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                readOnly={isUploading || !hydrated}
                aria-busy={!hydrated || undefined}
                className="pointer-coarse:h-11 aria-busy:cursor-wait aria-busy:opacity-50"
              />
            </div>
          </div>
        </div>
        {/* As when editing or creating, a phone's main action is under the
            page, which leaves the title row room for the folder. */}
        {phone && (
          <div className="flex shrink-0 border-t px-3 py-2">
            {uploadButton("h-11 flex-1")}
          </div>
        )}
      </div>
    </FilesWorkspace>
  );
};

export default UploadFilesPage;
