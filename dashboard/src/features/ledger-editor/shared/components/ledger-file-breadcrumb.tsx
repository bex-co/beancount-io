import { Fragment } from "react";
import { ChevronRight, FolderOpen } from "lucide-react";
import { cn } from "@/common/lib/utils/utils";
import { Link, useParams } from "@tanstack/react-router";
import { useTranslations } from "@/common/hooks/use-translations";

interface LedgerFileBreadcrumbProps {
  type: "file" | "dir";
  name?: string;
  path?: string;
  className?: string;
  /** Lead with a folder icon (standalone pages; a pane row has its own). */
  icon?: boolean;
  /** The open file has unsaved edits (announced after its name). */
  dirty?: boolean;
}

export default function LedgerFileBreadcrumb({
  type,
  name,
  path,
  className,
  icon = true,
  dirty = false,
}: LedgerFileBreadcrumbProps) {
  const { t } = useTranslations();

  // Try to get params from new routes first, fallback to any route params
  const params = useParams({ strict: false });
  const ledgerOwner = params.ledgerOwner;
  const ledgerName = params.ledgerName;

  const derivedName = name ?? (path ? path.split("/").pop() || "" : "");

  const segments = (path || "").split("/").filter(Boolean);
  const directoryLink = (dirPath: string, label: string, current = false) => (
    <Link
      to="/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$"
      params={{
        ledgerOwner: ledgerOwner ?? "",
        ledgerName: ledgerName ?? "",
        branch: "main",
        _splat: dirPath,
      }}
      aria-current={current ? "page" : undefined}
      // A segment never breaks inside a word; the row wraps or truncates.
      className={cn(
        "inline-flex min-h-6 min-w-6 items-center whitespace-nowrap rounded-sm underline-offset-4 hover:underline cursor-pointer",
        current
          ? "text-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <span dir="auto">{label}</span>
    </Link>
  );
  // Read as "Files / 2026 / name"; the chevron is for the eye only.
  const separator = (
    <>
      <ChevronRight
        aria-hidden="true"
        className="h-4 w-4 shrink-0 text-muted-foreground rtl:-scale-x-100"
      />
      <span className="sr-only">/</span>{" "}
    </>
  );
  const folderIcon = icon && (
    <FolderOpen
      className="h-5 w-5 shrink-0 text-muted-foreground"
      aria-hidden="true"
    />
  );

  // Directory breadcrumb: Files / seg1 / seg2 ...
  if (type === "dir") {
    return (
      <div className={cn("flex items-center gap-2 min-w-0", className)}>
        {folderIcon}
        <div className="flex min-w-0 flex-wrap items-center gap-x-1">
          {directoryLink("", t("ledgerEditor.files"), segments.length === 0)}
          {segments.map((seg, idx) => {
            const dirPath = segments.slice(0, idx + 1).join("/");
            return (
              <Fragment key={dirPath}>
                {" "}
                <span className="flex items-center gap-1">
                  {separator}
                  {directoryLink(dirPath, seg, idx === segments.length - 1)}
                </span>
              </Fragment>
            );
          })}
        </div>
      </div>
    );
  }

  // File breadcrumb: Files / ... / parentDir / filename. In a narrow pane only
  // the name shows, whole: its folder is above it and the tree button beside.
  const parentSegments = segments.slice(0, -1);
  return (
    <div className={cn("flex items-center gap-2 min-w-0", className)}>
      {folderIcon}
      <div className="flex min-w-0 items-center gap-1 text-base lg:text-sm">
        {/* Short of room, the folders are cut first, the outermost before the
            file's own: the name says which file this is. (The padding keeps
            a link's focus ring whole.) */}
        <span className="-m-1 hidden min-w-0 shrink-[999] items-center justify-end gap-1 overflow-hidden p-1 *:shrink-0 @2xl/pane:flex">
          {directoryLink("", t("ledgerEditor.files"))}
          {parentSegments.map((seg, idx) => {
            const dirPath = parentSegments.slice(0, idx + 1).join("/");
            return (
              <Fragment key={dirPath}>
                {" "}
                <span className="flex items-center gap-1">
                  {separator}
                  {directoryLink(dirPath, seg)}
                </span>
              </Fragment>
            );
          })}
          {derivedName && " "}
        </span>
        {derivedName && (
          <span className="hidden shrink-0 items-center @2xl/pane:flex">
            {separator}
          </span>
        )}
        {/* Names read apart: "Files 2026 card.bean", not "2026card.bean". */}
        {derivedName && " "}
        {derivedName && (
          <span
            dir="auto"
            className="min-w-0 truncate font-semibold text-foreground"
          >
            {derivedName}
          </span>
        )}
        {/* Save turns from outlined to filled with a draft; the title only
            tells assistive tech, so the name keeps its whole width. */}
        {dirty && (
          <span className="sr-only"> {t("ledgerEditor.unsavedChanges")}</span>
        )}
      </div>
    </div>
  );
}
