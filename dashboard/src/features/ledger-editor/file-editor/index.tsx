import {
  useParams,
  useSearch,
  useNavigate,
  ClientOnly,
} from "@tanstack/react-router";
import { useEffect } from "react";
import LedgerFileView from "./components/ledger-file-view";
import { FileLoadingView } from "./components/ledger-file-view/file-loading-error-views";
import { FilesWorkspace } from "../shared/components/files-workspace";
import { createLedgerId } from "@/common/lib/utils/encode";

export default function LedgerFilePage() {
  const params = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
  });
  const { ledgerOwner, ledgerName, branch } = params;
  const filePath = params._splat || "";

  const navigate = useNavigate();

  // Redirect to directory view if no file path is provided
  // The blob route should only be used for viewing specific files
  useEffect(() => {
    if (!filePath) {
      void navigate({
        to: "/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$",
        params: {
          ledgerOwner,
          ledgerName,
          branch: branch || "main",
          _splat: "", // Root directory
        },
        replace: true, // Replace history entry to prevent back button issues
      });
    }
  }, [filePath, navigate, ledgerOwner, ledgerName, branch]);

  const search = useSearch({
    from: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
  });

  const ledgerId = createLedgerId(ledgerOwner, ledgerName);

  return (
    <FilesWorkspace
      ledgerId={ledgerId}
      currentPath={filePath}
      currentType="file"
    >
      {/* The editor runs in the browser only; the server sends the pane's
          loading state at the editor's size, so nothing moves when it
          arrives. */}
      <ClientOnly fallback={<FileLoadingView filePath={filePath} />}>
        <LedgerFileView
          ledgerId={ledgerId}
          filePath={filePath}
          isEditMode={search.editMode}
          lineNumber={search.lineNumber}
        />
      </ClientOnly>
    </FilesWorkspace>
  );
}
