import { Link, useParams } from "@tanstack/react-router";
import { GitBranch } from "lucide-react";
import { PageSEO } from "@/common/components/seo/page-seo";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { createLedgerId } from "@/common/lib/utils/encode";
import { useHasUnsavedFiles } from "../hooks/use-file-drafts";
import { SUPPORTED_BRANCH } from "../lib/supported-branch";
import { FilePaneHeader, FilesWorkspace } from "./files-workspace";
import LedgerFileBreadcrumb from "./ledger-file-breadcrumb";

/** The Files routes' 404 for a branch they cannot show (w4/281). */
export function BranchNotFound() {
  const { t } = useTranslations();
  const {
    ledgerOwner = "",
    ledgerName = "",
    branch = "",
  } = useParams({
    strict: false,
  });
  const params = { branch, main: SUPPORTED_BRANCH };
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const hasUnsavedFiles = useHasUnsavedFiles(ledgerId);

  const page = (
    <>
      <PageSEO
        titleKey="seo.notFound.title"
        descriptionKey="ledgerEditor.branchNotFound"
        params={params}
        noIndex
      />
      <div className="flex flex-col items-center justify-center gap-4 py-8 text-center">
        <GitBranch className="h-8 w-8 text-muted-foreground" aria-hidden />
        {/* The page's one heading says what happened, as a missing folder's
            does. */}
        <h1 className="text-lg font-semibold">
          {t("ledgerEditor.branchNotFound", params)}
        </h1>
        <Button asChild>
          <Link
            to="/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$"
            params={{
              ledgerOwner,
              ledgerName,
              branch: SUPPORTED_BRANCH,
              _splat: "",
            }}
          >
            {t("ledgerEditor.browseMainFiles", params)}
          </Link>
        </Button>
      </div>
    </>
  );
  if (!hasUnsavedFiles) return page;
  // An unsaved file goes along here too, and only Files keeps it.
  return (
    <FilesWorkspace ledgerId={ledgerId} currentPath="" currentType="dir">
      <FilePaneHeader
        heading={false}
        title={<LedgerFileBreadcrumb type="dir" icon={false} />}
      />
      {page}
    </FilesWorkspace>
  );
}
