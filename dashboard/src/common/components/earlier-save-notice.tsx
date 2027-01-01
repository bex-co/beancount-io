import { useEffect, useRef } from "react";
import { ExternalLink } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/common/components/ui/alert";
import { Button } from "@/common/components/ui/button";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import type { DirectiveType } from "@/common/types/journal";

interface EarlierSaveNoticeProps {
  ledgerId: string;
  /** The days of the earlier save: `time` of its `EarlierSaveError`. */
  time: string;
  /**
   * The kind of the entry, where the form is not the Journal's own: the Journal
   * lists transactions and balances at first, and the entry would seem not to
   * be there.
   */
  entryType?: DirectiveType;
  title: string;
  description: string;
  journalLabel: string;
  anotherLabel: string;
  /** The form's entry is another one. The form is then submitted. */
  onAnother: () => void;
  /** Whether the form cannot be submitted as it is. */
  disabled?: boolean;
}

/**
 * Inside a form whose entry was not saved, since an earlier save of it may be
 * in the ledger (w31-routine/784). The Journal opens in a tab of its own, so
 * that what was typed stays here.
 */
export function EarlierSaveNotice({
  ledgerId,
  time,
  entryType,
  title,
  description,
  journalLabel,
  anotherLabel,
  onAnother,
  disabled,
}: EarlierSaveNoticeProps) {
  const notice = useRef<HTMLDivElement>(null);
  // It asks something, and may be far from the button that was pressed.
  useEffect(() => notice.current?.focus(), []);
  const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);
  const journal = `/ledger/${encodeURIComponent(ledgerOwner)}/${encodeURIComponent(ledgerName)}/journal`;
  const kind = entryType ? `&showEntryType=${entryType}` : "";

  return (
    <Alert ref={notice} tabIndex={-1}>
      <AlertTitle className="line-clamp-none">{title}</AlertTitle>
      <AlertDescription>
        <p>{description}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            asChild
            size="sm"
            className="h-auto min-h-8 shrink whitespace-normal pointer-coarse:min-h-11"
          >
            <a
              href={`${journal}?time=${encodeURIComponent(time)}${kind}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {journalLabel}
              <ExternalLink aria-hidden />
            </a>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-auto min-h-8 shrink whitespace-normal pointer-coarse:min-h-11"
            disabled={disabled}
            onClick={({ currentTarget: { form } }) => {
              // A number that the browser refuses leaves the question open.
              if (!form?.reportValidity()) return;
              onAnother();
              // This button goes with the question; the focus comes back to
              // the one that saves.
              form.querySelector<HTMLElement>('[type="submit"]')?.focus();
              form.requestSubmit();
            }}
          >
            {anotherLabel}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
