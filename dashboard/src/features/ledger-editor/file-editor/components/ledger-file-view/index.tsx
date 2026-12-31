import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useApolloClient, useQuery, useMutation } from "@apollo/client/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { useNavigate, useParams } from "@tanstack/react-router";
import {
  GetLedgerFileDocument,
  UpdateLedgerFileDocument,
  CreateLedgerFileDocument,
  DeleteLedgerFileDocument,
  GetLedgerErrorsDocument,
} from "@/graphql/definitions";
import type {
  GetLedgerFileQuery,
  CreateLedgerFileMutation,
  CreateLedgerFileMutationVariables,
  DeleteLedgerFileMutation,
  DeleteLedgerFileMutationVariables,
  UpdateLedgerFileMutation,
  UpdateLedgerFileMutationVariables,
} from "@/graphql/definitions";
import { track } from "@/common/analytics";
import { useLedgerWriteRefresh } from "@/common/hooks/use-apollo-cache";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { toast } from "sonner";
import { Button } from "@/common/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/common/components/ui/dialog";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  mayHaveBeenWritten,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { useFileNavigate } from "@/common/hooks/use-file-navigate";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { useWriteOutcome } from "@/common/hooks/use-write-outcome";
import { useBeancountSuggestions } from "../../../shared/hooks/use-beancount-suggestions";
import {
  discardFileDraft,
  useDirtyDraftBase,
} from "../../../shared/hooks/use-file-drafts";
import { getParentPath, getFilename } from "../../../shared/lib/utils";
import { nearestSurvivingDirectory } from "../../../shared/lib/surviving-directory";
import { LedgerFileLoadWarning } from "../../../shared/components/ledger-file-load-warning";
import {
  FileLoadingView,
  FileErrorView,
  FileNotFoundView,
} from "./file-loading-error-views";
import { FileContentView } from "./file-content-view";
import { deleteRefusalIncluders } from "./delete-refusal";
import { isSaveConflict } from "./save-conflict";
import {
  encodeFileEdit,
  matchesFileWrite,
  mayStillLand,
  readFileForVerification,
  type FileWriteCheck,
} from "../../../shared/lib/file-write";

type FileRevision = NonNullable<GetLedgerFileQuery["getLedgerFile"]>;

interface LedgerFileViewProps {
  ledgerId: string;
  filePath: string;
  isEditMode?: boolean;
  lineNumber?: number;
}

/** The ledger's root file, which the server refuses to delete. Only the root
 * path: a nested `accounts/main.bean` is an ordinary file. */
function isRootLedgerFile(path: string): boolean {
  return path.replace(/^\/+/, "") === "main.bean";
}

/** The server's refusal of an unsafe path (`assertSafeRepoPath`). */
function isRefusedPath(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some((item) => item.extensions?.code === "BAD_USER_INPUT")
  );
}

/** backend-v2's refusal for deleting it (`ledger-workflow.ts`). */
const ROOT_FILE_REFUSAL = /main\.bean file cannot be deleted/;

/**
 * Ledger file view container component
 * Handles data fetching and business logic (update/delete file operations)
 */
export default function LedgerFileView({
  ledgerId,
  filePath,
  isEditMode,
  lineNumber,
}: LedgerFileViewProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const refreshAfterWrite = useLedgerWriteRefresh();
  const client = useApolloClient();
  const fileNavigate = useFileNavigate();
  const navigate = useNavigate();
  const writeOutcome = useWriteOutcome(ledgerId);
  const params = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
  });
  const { data, loading, error, refetch } = useQuery(GetLedgerFileDocument, {
    variables: {
      ledgerId: ledgerId,
      path: filePath,
    },
    fetchPolicy: "cache-and-network",
  });

  // Fetch errors for the ledger with caching to improve performance
  const { data: errorsData } = useQuery(GetLedgerErrorsDocument, {
    variables: {
      ledgerId: ledgerId,
    },
    skip: !ledgerId,
    fetchPolicy: "cache-first", // Use cached errors if available
  });

  const [updateFileMutation] = useMutation<
    UpdateLedgerFileMutation,
    UpdateLedgerFileMutationVariables
  >(UpdateLedgerFileDocument);

  const [createFileMutation] = useMutation<
    CreateLedgerFileMutation,
    CreateLedgerFileMutationVariables
  >(CreateLedgerFileDocument);

  const [deleteFileMutation] = useMutation<
    DeleteLedgerFileMutation,
    DeleteLedgerFileMutationVariables
  >(DeleteLedgerFileDocument);

  const suggestions = useBeancountSuggestions(ledgerId);
  const [loadWarning, setLoadWarning] = useState<{
    ledgerId: string;
    filePath: string;
    paths: string[];
  } | null>(null);

  const readFile = data?.getLedgerFile;

  // A read that finds the file gone (deleted or moved in another tab, by a
  // collaborator or an agent) answers `null`, not an error. While the reader
  // holds an unsaved edit to it, the editor stays, on the revision the edit
  // was made against, and says so with a way to keep the edit as a file,
  // instead of unmounting it (w5/1396). A read that failed takes no edit away
  // either: the reader comes back to it, from a folder, while signed out.
  const draftBase = useDirtyDraftBase(ledgerId, filePath);
  const goneDraftBase =
    !readFile && data !== undefined && !error ? draftBase : undefined;
  const fileContent = readFile ?? draftBase;

  // A failed refetch (Out of date → Refresh, or after a write) keeps the file
  // this view already shows, with any unsaved draft, instead of an error page;
  // Apollo keeps that same file's last result in `data` (w4/m46). A refused
  // path is still not found.
  const failedRefresh =
    fileContent && error && !isRefusedPath(error) ? error : undefined;
  useRefreshFailedToast(failedRefresh, () => void refetch(), {
    reading: loading && Boolean(fileContent),
  });

  // A path the server refuses is not a file that failed to load: Try Again
  // could never succeed, so show it as not found.
  const { failure, retry, retrying } = useQueryRetry(
    fileContent || isRefusedPath(error) ? undefined : error,
    refetch,
    `${ledgerId}/${filePath}`,
  );

  // Filter errors for the current file
  // Use useMemo to prevent unnecessary re-renders and ensure stable reference
  const fileErrors = useMemo(() => {
    const allErrors = errorsData?.getLedgerErrors || [];
    return allErrors.filter((error) => error.filename === filePath);
  }, [errorsData?.getLedgerErrors, filePath]);

  // Handle entering edit mode - update URL with editMode=true
  const handleEnterEditMode = useCallback(() => {
    void navigate({
      to: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
      params,
      search: { editMode: true, lineNumber },
    });
  }, [navigate, params, lineNumber]);

  // Handle exiting edit mode - remove editMode from URL
  const handleExitEditMode = useCallback(() => {
    void navigate({
      to: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
      params,
      search: { lineNumber },
    });
  }, [navigate, params, lineNumber]);

  // The editor holds what was written, so the file view takes the new
  // revision from here instead of downloading the file again. Without its
  // commit the view would show the old one: refetch instead.
  const refreshWithRevision = (revision: FileRevision) =>
    refreshAfterWrite(
      revision.lastCommitSha
        ? (cache) =>
            cache.writeQuery({
              query: GetLedgerFileDocument,
              variables: { ledgerId, path: filePath },
              data: { getLedgerFile: revision },
            })
        : undefined,
    );

  const isStillOpen = () =>
    viewAliveRef.current &&
    viewScopeRef.current.ledgerId === ledgerId &&
    viewScopeRef.current.filePath === filePath;

  const applySavedRevision = (revision: FileRevision, notLoaded?: string[]) => {
    if (isStillOpen()) {
      if (notLoaded !== undefined) {
        setLoadWarning({ ledgerId, filePath, paths: notLoaded });
      }
    } else {
      toast.success(t("ledgerEditor.fileSavedSuccess"));
    }
    refreshWithRevision(revision);
  };

  // Answers the revision it made, which the next save goes against.
  const handleSaveFile = async (
    content: string,
    base: FileRevision,
  ): Promise<FileRevision | undefined> => {
    const before = writeOutcome.snapshot();
    const saved = encodeFileEdit(content, base.content);
    const { data: written } = await updateFileMutation({
      variables: {
        ledgerId: ledgerId,
        path: filePath,
        content: saved,
        sha: base.sha,
        message: t("ledgerEditor.updateFileCommit", { path: filePath }),
      },
      // The open editor keeps the draft and says what happened beside Save
      // (a conflict offers more, w2/110). Once another file or page is open,
      // only a toast can; the draft still waits in its file.
      onError: (error) => {
        if (
          !isStillOpen() &&
          !isDraftSessionError(error) &&
          !isSaveConflict(error) &&
          !mayHaveBeenWritten(error)
        ) {
          toast.error(
            t("ledgerEditor.fileNotSaved", {
              filename: getFilename(filePath),
              reason: formatError(error),
            }),
          );
        }
      },
      // The write has landed, so say so now. Revalidating the ledger costs
      // another round trip, so the new-error check runs behind the success
      // and warns after it (w1/m41).
      onCompleted: ({ updateLedgerFile: revision }) => {
        track("file_edited", {});
        // The open file's own Save says so; a toast on every ⌘S would
        // cover what is being written. Once another file or page is open,
        // only a toast can.
        void writeOutcome.report(before);
        applySavedRevision(
          { ...revision, content: saved },
          revision.notLoaded ?? [],
        );
      },
    });
    const revision = written?.updateLedgerFile;
    return revision ? { ...revision, content: saved } : undefined;
  };

  // Creates the file again, at its path, with the draft of a file deleted
  // elsewhere. A path that exists again by now is refused as a conflict
  // rather than overwritten, and re-read so the conflict notice can offer it.
  const handleSaveAsNewFile = async (
    content: string,
    base: FileRevision,
  ): Promise<FileRevision | undefined> => {
    const before = writeOutcome.snapshot();
    const saved = encodeFileEdit(content, base.content);
    const { data: created } = await createFileMutation({
      variables: {
        ledgerId,
        path: filePath,
        content: saved,
        message: t("ledgerEditor.createFileCommit", { path: filePath }),
      },
      onCompleted: ({ createLedgerFile: revision }) => {
        void writeOutcome.report(before);
        applySavedRevision(
          { ...revision, content: saved },
          revision.notLoaded ?? [],
        );
      },
    });
    const revision = created?.createLedgerFile;
    return revision ? { ...revision, content: saved } : undefined;
  };

  const handleLoadLatest = async (check?: FileWriteCheck) => {
    if (!check) return (await refetch()).data?.getLedgerFile ?? undefined;

    const filename = getFilename(filePath);
    let latest: FileRevision | null;
    try {
      if (goneDraftBase && isStillOpen()) {
        // A recreated path must leave the deleted-file view even when the
        // file there has different content.
        const result = await refetch();
        if (!result.data) throw new Error("No file revision in the refresh");
        latest = result.data.getLedgerFile;
      } else {
        latest = await readFileForVerification(client, ledgerId, filePath);
      }
    } catch (error) {
      if (!isStillOpen()) {
        toast.error(t("ledgerEditor.fileSaveUnconfirmed", { filename }));
      }
      throw error;
    }
    if (matchesFileWrite(latest, check.content)) {
      applySavedRevision(latest);
    } else if (!isStillOpen()) {
      toast.error(
        mayStillLand(check, latest)
          ? t("ledgerEditor.fileSaveUnconfirmed", { filename })
          : t("ledgerEditor.fileNotSaved", {
              filename,
              reason: formatError(check.error),
            }),
      );
    }
    return latest ?? undefined;
  };

  // One in-flight delete per file view: a second confirmation cannot
  // prepare an identical DeleteLedgerFile request (w4/1090).
  const deleteInFlightRef = useRef(false);

  // The files that still include this one, once a delete was refused for
  // that: the reader is asked whether to drop those lines (w21/587).
  const [includersToRemove, setIncludersToRemove] = useState<string[] | null>(
    null,
  );

  const handleDeleteFile = async (removeIncludes = false) => {
    if (!fileContent || deleteInFlightRef.current) return;
    deleteInFlightRef.current = true;
    try {
      await runDeleteFile(removeIncludes);
    } finally {
      deleteInFlightRef.current = false;
    }
  };

  // The view's current scope, for deciding whether a late delete success
  // still belongs to the journey on screen (w4/1091).
  const viewScopeRef = useRef({ ledgerId, filePath });
  viewScopeRef.current = { ledgerId, filePath };
  const viewAliveRef = useRef(true);
  useEffect(() => {
    viewAliveRef.current = true;
    return () => {
      viewAliveRef.current = false;
    };
  }, []);

  const runDeleteFile = async (removeIncludes: boolean) => {
    if (!fileContent) return;
    const journey = { ledgerId, filePath };
    // A deleted file can still be named by a `document` entry, which the
    // server does not refuse; the ledger then reports it missing (w2/121).
    const before = writeOutcome.snapshot();

    await deleteFileMutation({
      variables: {
        ledgerId: ledgerId,
        path: filePath,
        sha: fileContent.sha,
        message: t("ledgerEditor.deleteFileCommit", { path: filePath }),
        ...(removeIncludes ? { removeIncludes: true } : {}),
      },
      onError: (error) => {
        const includers = removeIncludes
          ? null
          : deleteRefusalIncluders(error.message, filePath);
        if (includers) {
          setIncludersToRemove(includers);
          return;
        }
        const refusedRoot = ROOT_FILE_REFUSAL.test(error.message);
        toast.error(
          refusedRoot
            ? t("ledgerEditor.rootFileCannotBeDeleted", {
                filename: "main.bean",
              })
            : formatError(error),
        );
      },
      onCompleted: async () => {
        toast.success(t("ledgerEditor.fileDeletedSuccess"));
        // Its unsaved edits have nowhere left to go.
        discardFileDraft(journey.ledgerId, journey.filePath);
        // The deletion counts wherever the reader went, but its success
        // navigation belongs only to the still-current file journey: a
        // reader who left for Journal stays there (w4/1091).
        const stillCurrent = () => {
          const current = viewScopeRef.current;
          return (
            viewAliveRef.current &&
            current.ledgerId === journey.ledgerId &&
            current.filePath === journey.filePath
          );
        };
        if (!stillCurrent()) {
          void writeOutcome.report(before);
          refreshAfterWrite();
          return;
        }
        // Back to the parent folder, or the nearest one that survived: Git
        // removes a folder with its last file (w4/1104). The error re-read
        // runs beside it and before leaving: this view's queries end when it
        // unmounts, and an aborted read would warn about nothing.
        const [directory] = await Promise.all([
          nearestSurvivingDirectory(
            client,
            journey.ledgerId,
            getParentPath(journey.filePath),
          ),
          writeOutcome.report(before),
        ]);
        refreshAfterWrite();
        if (!stillCurrent()) return;
        fileNavigate(journey.ledgerId, "dir", directory);
      },
    });
  };

  if (failure) {
    return (
      <FileErrorView filePath={filePath} onRetry={retry} retrying={retrying} />
    );
  }

  // cache-and-network can keep loading true after the first result; only treat
  // absence as confirmed when the query has a settled payload.
  if (data === undefined && !error) {
    return <FileLoadingView filePath={filePath} />;
  }

  if ((error && !failedRefresh) || !fileContent) {
    return <FileNotFoundView ledgerId={ledgerId} filePath={filePath} />;
  }

  return (
    <>
      {loadWarning?.ledgerId === ledgerId &&
        loadWarning.filePath === filePath && (
          <LedgerFileLoadWarning paths={loadWarning.paths} />
        )}
      {/* One file's editor, draft and scroll never serve another: the
          Files workspace stays mounted from file to file, so the content
          remounts per file here (w4/m46). */}
      <FileContentView
        key={`${ledgerId}:${filePath}`}
        filePath={filePath}
        fileContent={fileContent}
        onSave={handleSaveFile}
        onLoadLatest={handleLoadLatest}
        onSaveAsNew={handleSaveAsNewFile}
        deleted={goneDraftBase !== undefined}
        onDelete={
          isRootLedgerFile(filePath) || goneDraftBase
            ? undefined
            : () => handleDeleteFile()
        }
        isEditMode={isEditMode}
        lineNumber={lineNumber}
        errors={fileErrors}
        suggestions={suggestions}
        onEnterEditMode={handleEnterEditMode}
        onExitEditMode={handleExitEditMode}
      />
      <Dialog
        open={includersToRemove !== null}
        onOpenChange={(open) => {
          if (!open) setIncludersToRemove(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("ledgerEditor.deleteFileTitle")}</DialogTitle>
            <DialogDescription className="wrap-break-word">
              {t("ledgerEditor.deleteFileIncluded", {
                filename: getFilename(filePath),
                includers: (includersToRemove ?? []).join(", "),
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button
              variant="outline"
              onClick={() => setIncludersToRemove(null)}
              className="w-full sm:w-auto"
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setIncludersToRemove(null);
                void handleDeleteFile(true);
              }}
              className="w-full sm:w-auto"
            >
              {t("ledgerEditor.deleteFileRemoveInclude")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
