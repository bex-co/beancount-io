import type { JournalNote } from "@/common/types/journal";
import { AccountPath } from "@/common/components/account-name";
import { DescriptionParts } from "./description-parts";

interface NoteDescriptionProps {
  directive: JournalNote;
  compact?: boolean;
}

export function NoteDescription({ directive, compact }: NoteDescriptionProps) {
  // A note's tags and links, as a document's row shows them (w31-routine/341).
  const tags = directive.tags ?? [];
  const links = directive.links ?? [];
  const marks =
    tags.length + links.length === 0 ? undefined : compact ? (
      [
        ...tags.map((tag) => `#${tag}`),
        ...links.map((link) => `^${link}`),
      ].join(" ")
    ) : (
      <span className="mt-1 flex flex-wrap gap-1">
        {tags.map((tag) => (
          <span key={tag} className="tag text-xs">
            #{tag}
          </span>
        ))}
        {links.map((link) => (
          <span key={link} className="link text-xs">
            ^{link}
          </span>
        ))}
      </span>
    );
  return (
    <DescriptionParts
      compact={compact}
      primary={
        <span className="text-sm break-words">
          {/* The account the note is for, as every other account entry
              names its account. A compact line gives it the Account
              column instead (w5/1248). */}
          {!compact && (
            <>
              <AccountPath account={directive.account} className="font-mono" />
              {" · "}
            </>
          )}
          <span dir="auto">{directive.comment}</span>
        </span>
      }
      detail={marks}
    />
  );
}
