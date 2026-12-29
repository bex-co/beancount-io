import { renderEmailLink } from "./email-link";
import { EMAIL_STYLES } from "./email-theme";
import { escapeHtml, validateEmailUrl } from "../utils/url-validator";

/** One "label: value" line of a mail. Either side may be a name someone typed. */
export interface EmailFact {
  label: string;
  value: string;
  /** The page the fact is about; the label links to it. */
  url?: string;
}

// Line breaks, other control characters, and marks that reorder text.
const LAYOUT_CHARACTERS = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]+/gu;

/** A typed name kept to its own line, so it cannot add lines that read as ours. */
export function singleLine(text: string): string {
  return text.replace(LAYOUT_CHARACTERS, " ").trim();
}

export function renderFactHtml({ label, value, url }: EmailFact): string {
  const name = `<strong>${escapeHtml(singleLine(label))}</strong>`;
  return `
      <p class="email-muted" style="margin: 0 0 6px; ${EMAIL_STYLES.mutedText} overflow-wrap: anywhere;">
        ${url ? renderEmailLink(url, name) : name}: ${escapeHtml(singleLine(value))}
      </p>`;
}

export function renderFactText({ label, value, url }: EmailFact): string {
  const line = `- ${singleLine(label)}: ${singleLine(value)}`;
  return url ? `${line}\n  ${validateEmailUrl(url)}` : line;
}
