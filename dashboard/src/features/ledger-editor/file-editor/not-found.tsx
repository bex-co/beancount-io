import { useParams } from "@tanstack/react-router";
import { PageSEO } from "@/common/components/seo/page-seo";
import { createLedgerId } from "@/common/lib/utils/encode";
import { BranchNotFound } from "../shared/components/branch-not-found";
import { SUPPORTED_BRANCH } from "../shared/lib/supported-branch";
import { FileNotFoundView } from "./components/ledger-file-view/file-loading-error-views";

/** The blob route's 404: same view as before, never indexed. */
export function FileNotFound() {
  const { ledgerOwner, ledgerName, branch, _splat } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
  });
  const filePath = _splat ?? "";

  if (branch !== SUPPORTED_BRANCH) return <BranchNotFound />;

  return (
    <>
      <PageSEO
        titleKey="seo.notFound.title"
        descriptionKey="ledgerEditor.fileNotFound"
        params={{ path: filePath }}
        noIndex
      />
      <FileNotFoundView
        ledgerId={createLedgerId(ledgerOwner, ledgerName)}
        filePath={filePath}
      />
    </>
  );
}
