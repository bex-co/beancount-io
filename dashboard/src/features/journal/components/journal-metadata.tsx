import { Link } from "@tanstack/react-router";
import type { JournalDirectiveType } from "@/common/types/journal";
import { isWebAddress } from "@/common/lib/web-address";
import {
  displayableMetadataEntries,
  metadataValueText,
} from "./journal-metadata-entries";

const metadataLinkClass =
  "text-primary hover:text-primary/80 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring forced-colors:focus-visible:[outline-style:solid] forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2 forced-colors:focus-visible:outline-[CanvasText]";

export function JournalMetadataValue({ value }: { value: unknown }) {
  if (typeof value !== "string" || !isWebAddress(value)) {
    return metadataValueText(value);
  }

  return (
    <a
      href={value}
      target="_blank"
      rel="noopener noreferrer"
      className={`${metadataLinkClass} [overflow-wrap:anywhere]`}
    >
      {value}
    </a>
  );
}

interface JournalMetadataProps {
  directive: JournalDirectiveType;
  showMetadata: boolean;
  ledgerOwner?: string;
  ledgerName?: string;
}

export function JournalMetadata({
  directive,
  showMetadata,
  ledgerOwner,
  ledgerName,
}: JournalMetadataProps) {
  if (!showMetadata) return null;

  const filteredEntries = displayableMetadataEntries(directive.meta);

  if (filteredEntries.length === 0) return null;

  return (
    <ul className="metadata bg-muted/50 text-sm">
      {filteredEntries.map(([key, value]) => {
        // The ledger names the file a `document*` value links to, as Fava's
        // statement link does; a value no `document` entry matches has none.
        const file = directive.document_files?.[key];
        return (
          <li key={key} className="border-b border-border/50">
            <div className="flex items-center py-1">
              <span className="w-32 sm:w-48"></span>
              <span className="text-center px-2 text-muted-foreground text-xs sm:text-sm">
                {key}
              </span>
              <span className="min-w-0 flex-1 px-1 sm:px-2 text-xs sm:text-sm break-words">
                {file && ledgerOwner && ledgerName ? (
                  <Link
                    to="/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$"
                    params={{
                      ledgerOwner,
                      ledgerName,
                      branch: "main",
                      _splat: file,
                    }}
                    title={file}
                    className={metadataLinkClass}
                  >
                    {metadataValueText(value)}
                  </Link>
                ) : (
                  <JournalMetadataValue value={value} />
                )}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
