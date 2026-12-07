import { useId, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { DiscardDraftDialog } from "@/common/components/discard-draft-dialog";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { FilePaneHeader } from "../../../shared/components/files-workspace";
import { useFileDraft } from "../../../shared/hooks/use-file-drafts";
import LedgerFileBreadcrumb from "../../../shared/components/ledger-file-breadcrumb";
import { SUPPORTED_BRANCH } from "../../../shared/lib/supported-branch";
import { getParentPath } from "../../../shared/lib/utils";

interface FileLoadingViewProps {
  filePath: string;
}

interface FileErrorViewProps {
  filePath: string;
}

interface FileNotFoundViewProps {
  ledgerId: string;
  filePath: string;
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
 * Its h1 says so, as a missing folder's does; the title row keeps the path.
 * An unsaved edit to it (the file went in another tab, by the agent or by a
 * push) stays readable here, to copy or discard: leaving Files then never has
 * to drop it unseen.
 */
export const FileNotFoundView = ({
  ledgerId,
  filePath,
}: FileNotFoundViewProps) => {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);
  const browse = useRef<HTMLAnchorElement>(null);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FilePaneHeader title={title(filePath)} heading={false} />
      <div className="flex flex-1 flex-col items-center justify-center gap-6 overflow-y-auto p-6">
        <div className="text-center space-y-4">
          <h1 className="text-lg font-semibold">
            {t("ledgerEditor.fileNotFound", { path: filePath })}
          </h1>
          <Button asChild>
            <Link
              ref={browse}
              to="/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$"
              params={{
                ledgerOwner,
                ledgerName,
                branch: SUPPORTED_BRANCH,
                _splat: getParentPath(filePath),
              }}
            >
              {t("ledgerEditor.browseParentDirectory")}
            </Link>
          </Button>
        </div>
        <GoneFileDraft
          filePath={filePath}
          onDiscarded={() => browse.current?.focus()}
        />
      </div>
    </div>
  );
};

function GoneFileDraft({
  filePath,
  onDiscarded,
}: {
  filePath: string;
  onDiscarded: () => void;
}) {
  const { t } = useTranslations();
  const [draft, setDraft] = useFileDraft(filePath);
  const [asking, setAsking] = useState(false);
  const noticeId = useId();
  if (!draft?.dirty) return null;
  return (
    <section
      aria-labelledby={noticeId}
      className="flex w-full max-w-3xl flex-col gap-3"
    >
      <p id={noticeId} className="text-base md:text-sm">
        {t("ledgerEditor.goneFileDraft")}
      </p>
      {/* Read-only text, so it can also be selected and copied by hand when
          the clipboard is refused. */}
      <textarea
        readOnly
        aria-labelledby={noticeId}
        value={draft.content}
        rows={10}
        wrap="off"
        dir="ltr"
        spellCheck={false}
        className="w-full resize-y rounded-md border bg-muted/40 p-3 font-mono text-base outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
      />
      <div className="flex flex-wrap gap-2 pointer-coarse:[&_button]:min-h-11">
        <Button
          type="button"
          size="sm"
          onClick={() =>
            void navigator.clipboard.writeText(draft.content).then(
              () => toast.success(t("common.copied")),
              () => toast.error(t("common.copyFailed")),
            )
          }
        >
          {t("ledgerEditor.copyMyEdit")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => setAsking(true)}
        >
          {t("common.discardDraft")}
        </Button>
      </div>
      <DiscardDraftDialog
        open={asking}
        onKeep={() => setAsking(false)}
        onDiscard={() => {
          setAsking(false);
          setDraft(null);
          // After the dialog has handed focus back, which it cannot do to a
          // button that is gone.
          setTimeout(onDiscarded);
        }}
      />
    </section>
  );
}
