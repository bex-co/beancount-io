import { useLoaderData, useParams } from "@tanstack/react-router";
import LedgerDirectoryView from "./components/ledger-directory-view";
import { FilesWorkspace } from "../shared/components/files-workspace";
import { createLedgerId } from "@/common/lib/utils/encode";

export default function LedgerDirectoryPage() {
  const params = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$",
  });
  const { ledgerOwner, ledgerName } = params;
  const dirPath = params._splat || "";
  const loaded = useLoaderData({
    from: "/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$",
  });

  const ledgerId = createLedgerId(ledgerOwner, ledgerName);

  return (
    <FilesWorkspace ledgerId={ledgerId} currentPath={dirPath} currentType="dir">
      <LedgerDirectoryView
        ledgerId={ledgerId}
        currentPath={dirPath}
        initialReadFailed={loaded?.readFailed}
        variant="pane"
      />
    </FilesWorkspace>
  );
}
