import { Fragment } from "react";
import type { JournalNote } from "@/common/types/journal";
import { AccountPath } from "@/common/components/account-name";
import { AddMarkFilterLink } from "@/common/components/mark-filter-link";
import { usePartSeparator } from "@/common/hooks/use-part-separator";
import { DescriptionParts } from "./description-parts";

interface NoteDescriptionProps {
  directive: JournalNote;
  compact?: boolean;
}

export function NoteDescription({ directive, compact }: NoteDescriptionProps) {
  // Before the comment: Persian's "، ", not a middle dot that read as its zero
  // `۰` beside a comment's digits (w23-routine/391).
  const separator = usePartSeparator();
  // A note's tags and links, as a document's row shows them (w31-routine/341),
  // each one narrowing the list to what carries it (w5/1266).
  const markList = [
    ...(directive.tags ?? []).map((tag) => `#${tag}`),
    ...(directive.links ?? []).map((link) => `^${link}`),
  ];
  const marks =
    markList.length === 0 ? undefined : compact ? (
      <span className="text-primary">
        {markList.map((mark, index) => (
          <Fragment key={mark}>
            {index > 0 && " "}
            <AddMarkFilterLink mark={mark} />
          </Fragment>
        ))}
      </span>
    ) : (
      <span className="mt-1 flex flex-wrap gap-1 text-xs text-primary">
        {markList.map((mark) => (
          <AddMarkFilterLink key={mark} mark={mark} />
        ))}
      </span>
    );
  return (
    <DescriptionParts
      compact={compact}
      primary={
        <span className="text-sm break-words">
          {/* The compact row shows the account under the comment. */}
          {!compact && (
            <>
              <AccountPath account={directive.account} className="font-mono" />
              {separator}
            </>
          )}
          <span dir="auto">{directive.comment}</span>
        </span>
      }
      detail={marks}
    />
  );
}
