import { useQuery } from "@apollo/client/react";
import { Button } from "@/common/components/ui/button";
import {
  FileText,
  Folder,
  ArrowLeft,
  Calendar,
  HardDrive,
  History,
  Plus,
  Upload,
  GitBranch,
} from "lucide-react";
import { GetLedgerDirContentDocument } from "@/graphql/definitions";
import { cn } from "@/common/lib/utils/utils";
import { formatDateTime } from "@/common/lib/format";
import { Link } from "@tanstack/react-router";
import { useHydrated } from "@/common/hooks/use-hydrated";
import { formatFileSize } from "@/common/lib/format/format-file-size";
import { compareDirEntries, getParentPath } from "../../shared/lib/utils";
import LedgerFileBreadcrumb from "../../shared/components/ledger-file-breadcrumb";
import { FilePaneHeader } from "../../shared/components/files-workspace";
import { ErrorCount } from "../../shared/components/error-count";
import { useErrorCounts } from "../../shared/hooks/use-error-counts";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { useTranslations } from "@/common/hooks/use-translations";
import { LedgerWritePermission } from "@/common/components/ledger-permission/write";
import LedgerCloneUrlMenu from "./ledger-clone-url-menu";
import { ReadmeCard } from "@/common/components/readme-card";
import { Skeleton } from "@/common/components/ui/skeleton";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { isMissingDirectory } from "../../shared/lib/surviving-directory";
import { DirectoryNotFoundView } from "../not-found";

interface LedgerDirectoryViewProps {
  ledgerId: string;
  currentPath: string;
  initialReadFailed?: boolean;
  /**
   * `pane`: the folder side of the Files workspace, with its title row and
   * a body that scrolls on its own. `page`: a standalone directory view.
   */
  variant?: "page" | "pane";
}

const DirectoryHeading = ({
  currentPath,
  subtitle,
}: {
  currentPath?: string;
  subtitle?: string;
}) => (
  <div className="min-w-0">
    <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
      <LedgerFileBreadcrumb type="dir" path={currentPath} />
    </h1>
    {subtitle && (
      <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>
    )}
  </div>
);

const ListSkeleton = ({ pane }: { pane: boolean }) => (
  <div
    aria-hidden="true"
    className={cn(
      "overflow-clip rounded-xl border",
      pane ? "rounded-lg" : "bg-card shadow-sm",
    )}
  >
    {Array.from({ length: 6 }).map((_, i) => (
      <div
        key={i}
        className="flex items-center justify-between px-4 py-3 border-b border-border last:border-b-0"
      >
        <div className="flex items-center gap-3 flex-1">
          <Skeleton className="h-5 w-5 shrink-0" />
          <Skeleton className="h-4 w-40" />
        </div>
        <div className="flex items-center gap-4">
          <Skeleton className="hidden sm:block h-4 w-14" />
          <Skeleton className="hidden sm:block h-4 w-28" />
        </div>
      </div>
    ))}
  </div>
);

const DirectoryErrorBody = ({
  retry,
  retrying,
}: {
  retry: () => void;
  retrying: boolean;
}) => {
  const { t } = useTranslations();
  return (
    <div className="flex items-center justify-center py-8">
      <div className="text-center">
        <p role="alert" className="text-destructive mb-4">
          {t("ledgerEditor.failedToLoadDirectory")}
        </p>
        <Button type="button" onClick={retry} loading={retrying}>
          {t("common.tryAgain")}
        </Button>
      </div>
    </div>
  );
};

/**
 * Directory view component for displaying folder contents
 */
export default function LedgerDirectoryView({
  ledgerId,
  currentPath,
  initialReadFailed = false,
  variant = "page",
}: LedgerDirectoryViewProps) {
  const pane = variant === "pane";
  const { data, loading, error, refetch } = useQuery(
    GetLedgerDirContentDocument,
    {
      variables: {
        ledgerId: ledgerId,
        dirPath: currentPath || null,
      },
      skip: !ledgerId,
    },
  );
  const isLoading = loading && !data;
  const { failure, retry, retrying } = useQueryRetry(
    data ? undefined : (error ?? (initialReadFailed || undefined)),
    refetch,
    `${ledgerId}/${currentPath}`,
  );
  // A failed refresh keeps the listing, as the tree beside it does.
  useRefreshFailedToast(
    data && !isMissingDirectory(error) ? error : undefined,
    () => void refetch(),
    { reading: loading && Boolean(data) },
  );
  const errorCounts = useErrorCounts(ledgerId);
  // The server renders in its own zone, the browser in the reader's: the
  // first pass names one zone both agree on, then the reader's takes over,
  // so hydration never meets a different time (React #418).
  const hydrated = useHydrated();
  const dateIn = hydrated ? undefined : { timeZone: "UTC" };

  const dirContent = data?.getLedgerDirContent;
  const { t, i18n } = useTranslations();
  const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);
  const branch = "main";
  const ledgerParams = { ledgerOwner, ledgerName };
  const folderParams = { ...ledgerParams, branch, _splat: currentPath };

  const readmeFile = dirContent?.find(
    (item) => item.type === "file" && item.name.toLowerCase() === "readme.md",
  );

  if (isMissingDirectory(error)) {
    return (
      <>
        {/* It lists nothing, so a narrow pane needs the tree's button. */}
        {pane && (
          <FilePaneHeader
            heading={false}
            title={
              <LedgerFileBreadcrumb
                type="dir"
                path={currentPath}
                icon={false}
              />
            }
          />
        )}
        <DirectoryNotFoundView
          ledgerOwner={ledgerOwner}
          ledgerName={ledgerName}
          dirPath={currentPath}
        />
      </>
    );
  }

  // In a pane, labels give way to icons where the title row is narrow; Create
  // File leads at every width, as the folder's one primary action.
  const paneActions = (
    <>
      <LedgerWritePermission>
        <Button
          asChild
          variant="default"
          size="sm"
          className="max-sm:size-8 max-sm:px-0 pointer-coarse:min-h-11 pointer-coarse:px-4 max-sm:pointer-coarse:size-11 max-sm:pointer-coarse:px-0"
        >
          <Link
            to="/ledger/$ledgerOwner/$ledgerName/files/new/$branch/$"
            params={folderParams}
            aria-label={t("ledgerEditor.createFile")}
          >
            <Plus aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">
              {t("ledgerEditor.createFile")}
            </span>
          </Link>
        </Button>
        <Button
          asChild
          variant="outline"
          size="sm"
          className="max-sm:size-8 max-sm:px-0 pointer-coarse:min-h-11 pointer-coarse:px-4 max-sm:pointer-coarse:size-11 max-sm:pointer-coarse:px-0"
        >
          <Link
            to="/ledger/$ledgerOwner/$ledgerName/files/upload/$branch/$"
            params={folderParams}
            search={{}}
            aria-label={t("ledgerEditor.uploadFiles")}
          >
            <Upload aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">
              {t("ledgerEditor.uploadFiles")}
            </span>
          </Link>
        </Button>
      </LedgerWritePermission>
      <Button
        asChild
        variant="outline"
        size="sm"
        className="max-md:size-8 max-md:px-0 pointer-coarse:min-h-11 pointer-coarse:px-4 max-md:pointer-coarse:size-11 max-md:pointer-coarse:px-0"
      >
        <Link
          to="/ledger/$ledgerOwner/$ledgerName/commits"
          params={ledgerParams}
          aria-label={t("commits.versionHistory")}
        >
          <History aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span className="hidden md:inline">
            {t("commits.versionHistory")}
          </span>
        </Link>
      </Button>
      <LedgerCloneUrlMenu ledgerId={ledgerId} compact />
    </>
  );

  const body = failure ? (
    <DirectoryErrorBody retry={retry} retrying={retrying} />
  ) : isLoading ? (
    <ListSkeleton pane={pane} />
  ) : !dirContent || dirContent.length === 0 ? (
    <div
      className={cn(
        "flex items-center justify-center border py-12",
        pane ? "rounded-lg" : "rounded-xl bg-card shadow-sm",
      )}
    >
      <div className="text-center">
        <Folder className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
        <p className="text-muted-foreground">
          {t("ledgerEditor.thisDirectoryIsEmpty")}
        </p>
      </div>
    </div>
  ) : (
    <ul
      className={cn(
        "overflow-clip border",
        pane ? "rounded-lg" : "rounded-xl bg-card shadow-sm",
      )}
    >
      {[...dirContent].sort(compareDirEntries).map((item) => {
        const date = formatDateTime(item.lastCommitterDate, dateIn);
        const errors =
          errorCounts.get(item.type === "dir" ? `${item.path}/` : item.path) ??
          0;
        return (
          <li
            key={item.path}
            className="border-b border-border last:border-b-0"
          >
            <Link
              to={
                item.type === "dir"
                  ? "/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$"
                  : "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$"
              }
              params={{
                ledgerOwner,
                ledgerName,
                branch,
                _splat: item.path,
              }}
              className={cn(
                "flex items-center justify-between px-4 py-3 pointer-coarse:min-h-12",
                "hover:bg-accent cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset forced-colors:focus-visible:[outline-style:solid] forced-colors:focus-visible:outline-2 forced-colors:focus-visible:-outline-offset-2 forced-colors:focus-visible:outline-[CanvasText]",
              )}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {item.type === "dir" ? (
                  <Folder
                    aria-hidden="true"
                    className="h-5 w-5 text-muted-foreground shrink-0"
                  />
                ) : (
                  <FileText
                    aria-hidden="true"
                    className="h-5 w-5 text-muted-foreground shrink-0"
                  />
                )}
                <div className="flex min-w-0 flex-1 items-center">
                  <div
                    dir="auto"
                    className="w-fit max-w-full font-medium truncate"
                  >
                    {item.name}
                  </div>
                  <ErrorCount count={errors} label className="ms-0" />
                </div>
              </div>
              <div className="flex items-center gap-2 sm:gap-4 text-xs sm:text-sm text-muted-foreground ms-2 tabular-nums">
                {item.type === "file" && (
                  <div className="flex items-center gap-1">
                    <HardDrive
                      aria-hidden="true"
                      className="hidden sm:block h-4 w-4"
                    />
                    {/* Read as "name, size, date", not run together. */}
                    <span className="sr-only">, </span>
                    <span className="whitespace-nowrap">
                      {formatFileSize(item.size, i18n.language)}
                    </span>
                  </div>
                )}
                {date && (
                  <div className="hidden sm:flex items-center gap-1">
                    <Calendar aria-hidden="true" className="h-4 w-4" />
                    <span className="sr-only">, </span>
                    <time
                      dateTime={item.lastCommitterDate ?? undefined}
                      className="whitespace-nowrap"
                    >
                      {date}
                    </time>
                  </div>
                )}
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );

  if (pane) {
    return (
      <>
        <FilePaneHeader
          treeButton={false}
          title={
            <LedgerFileBreadcrumb type="dir" path={currentPath} icon={false} />
          }
          actions={paneActions}
        />
        <div
          data-main-scroll=""
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto outline-none"
        >
          <div className="space-y-4 p-3">
            {body}
            {readmeFile && !failure && !isLoading && (
              <ReadmeCard
                ledgerId={ledgerId}
                path={readmeFile.path}
                headingOffset={1}
              />
            )}
          </div>
        </div>
      </>
    );
  }

  if (failure) {
    return (
      <div>
        <div className="mb-4">
          <DirectoryHeading currentPath={currentPath} />
        </div>
        <DirectoryErrorBody retry={retry} retrying={retrying} />
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <DirectoryHeading
          currentPath={currentPath}
          subtitle={isLoading ? undefined : ledgerName}
        />
        {isLoading ? (
          <div className="flex items-center gap-2">
            <Skeleton className="h-8 w-8 sm:w-24" />
            <Skeleton className="h-8 w-8 sm:w-24" />
            <Skeleton className="h-8 w-8 sm:w-24" />
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <LedgerWritePermission>
              <Button
                asChild
                variant="default"
                size="sm"
                className="flex items-center gap-1.5 pointer-coarse:min-h-11 pointer-coarse:px-4"
              >
                <Link
                  to="/ledger/$ledgerOwner/$ledgerName/files/new/$branch/$"
                  params={folderParams}
                  aria-label={t("ledgerEditor.createFile")}
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>{t("ledgerEditor.createFile")}</span>
                </Link>
              </Button>
            </LedgerWritePermission>

            <LedgerWritePermission>
              <Button
                asChild
                variant="outline"
                size="sm"
                className="flex items-center gap-1.5 pointer-coarse:min-h-11 pointer-coarse:px-4"
              >
                <Link
                  to="/ledger/$ledgerOwner/$ledgerName/files/upload/$branch/$"
                  params={folderParams}
                  search={{}}
                  aria-label={t("ledgerEditor.uploadFiles")}
                >
                  <Upload className="h-4 w-4 shrink-0" />
                  <span>{t("ledgerEditor.uploadFiles")}</span>
                </Link>
              </Button>
            </LedgerWritePermission>

            <Button
              asChild
              variant="outline"
              size="sm"
              className="flex items-center gap-1.5 pointer-coarse:min-h-11 pointer-coarse:px-4"
            >
              <Link
                to="/ledger/$ledgerOwner/$ledgerName/commits"
                params={ledgerParams}
                aria-label={t("commits.versionHistory")}
              >
                <GitBranch className="h-4 w-4 shrink-0" />
                <span>{t("commits.versionHistory")}</span>
              </Link>
            </Button>

            <LedgerCloneUrlMenu ledgerId={ledgerId} />

            {currentPath && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="flex items-center gap-1.5 pointer-coarse:min-h-11 pointer-coarse:px-4"
              >
                <Link
                  to="/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$"
                  params={{
                    ...folderParams,
                    _splat: getParentPath(currentPath),
                  }}
                  aria-label={t("common.back")}
                >
                  <ArrowLeft className="h-4 w-4 shrink-0 rtl:rotate-180" />
                  <span>{t("common.back")}</span>
                </Link>
              </Button>
            )}
          </div>
        )}
      </div>
      {body}
      {readmeFile && (
        <div className="mt-4">
          <ReadmeCard
            ledgerId={ledgerId}
            path={readmeFile.path}
            headingOffset={1}
          />
        </div>
      )}
    </div>
  );
}
