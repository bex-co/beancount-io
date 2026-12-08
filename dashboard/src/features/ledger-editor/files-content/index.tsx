import { useParams, useSearch } from "@tanstack/react-router";
import LedgerDirectoryView from "@/features/ledger-editor/directory-browse/components/ledger-directory-view";
import { createLedgerId } from "@/common/lib/utils/encode";
import { FilesWorkspace } from "../shared/components/files-workspace";

export default function FilesContentPage() {
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/files/content",
  });
  const { path } = useSearch({
    from: "/ledger/$ledgerOwner/$ledgerName/files/content",
  });

  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const currentPath = path || "";

  return (
    <FilesWorkspace
      ledgerId={ledgerId}
      currentPath={currentPath}
      currentType="dir"
    >
      <LedgerDirectoryView
        ledgerId={ledgerId}
        currentPath={currentPath}
        variant="pane"
      />
    </FilesWorkspace>
  );
}
