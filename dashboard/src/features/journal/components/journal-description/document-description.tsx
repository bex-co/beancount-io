import { Link } from "@tanstack/react-router";
import { AddMarkFilterLink } from "@/common/components/mark-filter-link";
import type { JournalDocument } from "@/common/types/journal";

interface DocumentDescriptionProps {
  directive: JournalDocument;
  ledgerOwner?: string;
  ledgerName?: string;
}

/**
 * The attached file, as a real link: ⌘/Ctrl-click and middle-click open it in
 * a new tab, as the Documents page's filename does (w5/1238).
 */
function DocumentFileLink({
  ledgerOwner,
  ledgerName,
  path,
  filename,
}: {
  ledgerOwner: string;
  ledgerName: string;
  path: string;
  filename: string;
}) {
  return (
    <Link
      to="/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$"
      params={{ ledgerOwner, ledgerName, branch: "main", _splat: path }}
      dir="auto"
      title={path}
      className="inline-block max-w-full rounded-sm text-start text-sm text-primary underline underline-offset-2 [overflow-wrap:anywhere] hover:text-primary/80 focus-visible:ring-2 focus-visible:ring-ring forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2 forced-colors:focus-visible:outline-[CanvasText]"
      // The row behind it opens Entry Context; the file is its own place.
      onClick={(event) => event.stopPropagation()}
    >
      {filename}
    </Link>
  );
}

export function DocumentDescription({
  directive,
  ledgerOwner,
  ledgerName,
}: DocumentDescriptionProps) {
  const filename = directive.filename.split("/").pop() || directive.filename;
  return (
    <div className="min-w-0 flex-1 px-2">
      <div className="font-mono text-sm break-all">{directive.account}</div>
      {ledgerOwner && ledgerName ? (
        <DocumentFileLink
          ledgerOwner={ledgerOwner}
          ledgerName={ledgerName}
          path={directive.filename}
          filename={filename}
        />
      ) : (
        <span dir="auto" className="text-sm [overflow-wrap:anywhere]">
          {filename}
        </span>
      )}
      {(directive.tags.length > 0 || directive.links.length > 0) && (
        // Each one narrows the list to what carries it, as on a transaction.
        <div className="mt-1 flex flex-wrap gap-1 text-xs text-primary">
          {[
            ...directive.tags.map((tag) => `#${tag}`),
            ...directive.links.map((link) => `^${link}`),
          ].map((mark) => (
            <AddMarkFilterLink key={mark} mark={mark} />
          ))}
        </div>
      )}
    </div>
  );
}
