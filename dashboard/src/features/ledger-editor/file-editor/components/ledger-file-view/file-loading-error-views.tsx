import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { FilePaneHeader } from "../../../shared/components/files-workspace";
import LedgerFileBreadcrumb from "../../../shared/components/ledger-file-breadcrumb";

interface FileLoadingViewProps {
  filePath: string;
}

interface FileErrorViewProps {
  filePath: string;
}

interface FileNotFoundViewProps {
  filePath: string;
  onBrowseParent: () => void;
}

/** Grey bars where the editor's first lines will be, past its gutter. */
export function EditorLinesSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex min-h-0 w-full flex-1 flex-col gap-2.5 px-3 py-3 ps-12"
    >
      {[62, 48, 70, 0, 55, 44, 66, 0, 58, 40].map((width, row) => (
        <div
          key={row}
          className={width ? "h-3 rounded-sm bg-muted" : "h-3"}
          style={width ? { width: `${width}%` } : undefined}
        />
      ))}
    </div>
  );
}

const title = (filePath: string) => (
  <LedgerFileBreadcrumb type="file" path={filePath} icon={false} />
);

/**
 * The file pane while its file loads: the same title row and an editor-sized
 * body, so the loaded file replaces it without moving anything.
 */
export const FileLoadingView = ({ filePath }: FileLoadingViewProps) => {
  const { t } = useTranslations();
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy="true">
      <FilePaneHeader title={title(filePath)} />
      <p className="sr-only" role="status">
        {t("ledgerEditor.loadingFileContent")}
      </p>
      <EditorLinesSkeleton />
      <div className="h-9 shrink-0 border-t" aria-hidden="true" />
    </div>
  );
};

/**
 * Error view component for file content
 */
export const FileErrorView = ({ filePath }: FileErrorViewProps) => {
  const { t } = useTranslations();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FilePaneHeader title={title(filePath)} />
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="text-center">
          <p role="alert" className="text-destructive mb-4">
            {t("ledgerEditor.failedToLoadFileContent")}
          </p>
          <Button onClick={() => window.location.reload()}>
            {t("common.tryAgain")}
          </Button>
        </div>
      </div>
    </div>
  );
};

/**
 * Settled success with a null file — the path is absent, not a failed request.
 */
export const FileNotFoundView = ({
  filePath,
  onBrowseParent,
}: FileNotFoundViewProps) => {
  const { t } = useTranslations();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FilePaneHeader title={title(filePath)} />
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="text-center space-y-4">
          <p className="text-muted-foreground">
            {t("ledgerEditor.fileNotFound", { path: filePath })}
          </p>
          <Button type="button" onClick={onBrowseParent}>
            {t("ledgerEditor.browseParentDirectory")}
          </Button>
        </div>
      </div>
    </div>
  );
};
