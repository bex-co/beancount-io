import { Link } from "@tanstack/react-router";
import type { JournalQuery } from "@/common/types/journal";
import { DescriptionParts } from "./description-parts";

interface QueryDescriptionProps {
  directive: JournalQuery;
  ledgerOwner?: string;
  ledgerName?: string;
  compact?: boolean;
}

export function QueryDescription({
  directive,
  ledgerOwner,
  ledgerName,
  compact,
}: QueryDescriptionProps) {
  return (
    <DescriptionParts
      compact={compact}
      primary={
        ledgerOwner && ledgerName ? (
          <Link
            to="/ledger/$ledgerOwner/$ledgerName/query"
            params={{ ledgerOwner, ledgerName }}
            search={{
              query: `run "${directive.name.replace(/["\\]/g, "\\$&")}"`,
            }}
            dir="auto"
            className="text-sm font-medium text-primary underline underline-offset-2 [overflow-wrap:anywhere]"
          >
            {directive.name}
          </Link>
        ) : (
          <span className="text-sm font-medium">{directive.name}</span>
        )
      }
      detail={
        directive.query_string && (
          <span className="font-mono text-xs break-all">
            {directive.query_string}
          </span>
        )
      }
    />
  );
}
