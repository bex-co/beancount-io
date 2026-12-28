import { renderEmailWrapper } from "../components/email-wrapper";
import { EMAIL_STYLES } from "../components/email-theme";
import { escapeHtml, validateEmailUrl } from "../utils/url-validator";

/** An API key as the dashboard lists it: never its secret or its prefix. */
interface PasswordChangedApiKey {
  name: string;
  /** "October 17, 2027" */
  createdAt: string;
  /** "December 20, 2026"; absent when the key has never been used. */
  lastUsedAt?: string;
}

/** An SSH key as the dashboard lists it: never the public key itself. */
interface PasswordChangedSshKey {
  title: string;
  /** "SHA256:…", as the dashboard shows it. */
  fingerprint: string;
  /** "October 17, 2027"; absent when the Git host gave no valid date. */
  createdAt?: string;
}

/** The keys of one kind that still work, or null when they could not be listed. */
type KeyList<T> = {
  keys: T[];
  /** More keys exist than are listed. */
  truncated: boolean;
} | null;

export interface PasswordChangedParams {
  /** "December 21, 2026 at 14:03 UTC" */
  changedAt: string;
  apiKeys: KeyList<PasswordChangedApiKey>;
  sshKeys: KeyList<PasswordChangedSshKey>;
  /** Dashboard page where API keys are revoked. */
  apiKeysUrl: string;
  /** Dashboard page where SSH keys are removed. */
  sshKeysUrl: string;
  /** Where a new password reset starts, for someone who did not make this change. */
  forgotPasswordUrl: string;
}

const LEAD =
  "Every browser, app and connection that was signed in to your account has been signed out.";
const KEYS_NOTE =
  "API keys and SSH keys keep working after a password change. Check that you recognize each one below.";
const NOT_YOU_TITLE = "Didn't change your password?";
const NOT_YOU =
  "Reset it again right away, then revoke any API key or SSH key you don't recognize.";

function changedLine(changedAt: string): string {
  return `The password for your Beancount.io account was changed on ${changedAt}.`;
}

function apiKeyLine(key: PasswordChangedApiKey): string {
  const used = key.lastUsedAt ? `last used ${key.lastUsedAt}` : "never used";
  return `created ${key.createdAt}, ${used}`;
}

function sshKeyLine(key: PasswordChangedSshKey): string {
  return key.createdAt
    ? `${key.fingerprint}, added ${key.createdAt}`
    : key.fingerprint;
}

/** What a section says besides its keys: none, unreadable, or cut short. */
function listNote(
  list: KeyList<unknown>,
  kind: "API keys" | "SSH keys",
): string | null {
  if (!list)
    return `We couldn't list your ${kind} just now. Review them on the page below.`;
  if (list.keys.length === 0) return `You have no active ${kind}.`;
  if (list.truncated)
    return `Showing the first ${list.keys.length}. See them all on the page below.`;
  return null;
}

interface Section {
  title: "API keys" | "SSH keys";
  list: KeyList<unknown>;
  lines: { label: string; detail: string }[];
  url: string;
  action: string;
}

function sections(params: PasswordChangedParams): Section[] {
  return [
    {
      title: "API keys",
      list: params.apiKeys,
      lines: (params.apiKeys?.keys ?? []).map((key) => ({
        label: key.name,
        detail: apiKeyLine(key),
      })),
      url: params.apiKeysUrl,
      action: "Review or revoke API keys",
    },
    {
      title: "SSH keys",
      list: params.sshKeys,
      lines: (params.sshKeys?.keys ?? []).map((key) => ({
        label: key.title,
        detail: sshKeyLine(key),
      })),
      url: params.sshKeysUrl,
      action: "Review or remove SSH keys",
    },
  ];
}

function renderSectionHtml(section: Section): string {
  const note = listNote(section.list, section.title);
  const url = escapeHtml(validateEmailUrl(section.url));
  return `
    <div class="email-callout" style="${EMAIL_STYLES.callout}">
      <p class="email-callout-title" style="${EMAIL_STYLES.calloutTitle}">
        ${section.title}
      </p>
      ${section.lines
        .map(
          (line) => `
      <p class="email-muted" style="margin: 0 0 6px; ${EMAIL_STYLES.mutedText} overflow-wrap: anywhere;">
        <strong>${escapeHtml(line.label)}</strong>: ${escapeHtml(line.detail)}
      </p>`,
        )
        .join("")}
      ${note ? `<p class="email-muted" style="margin: 0 0 6px; ${EMAIL_STYLES.mutedText}">${escapeHtml(note)}</p>` : ""}
      <p class="email-muted" style="margin: 8px 0 0; ${EMAIL_STYLES.mutedText}">
        <a class="email-link" href="${url}" style="${EMAIL_STYLES.link}">${section.action}</a>
      </p>
    </div>`;
}

export function renderPasswordChangedHtml(
  params: PasswordChangedParams,
): string {
  const forgotPasswordUrl = escapeHtml(
    validateEmailUrl(params.forgotPasswordUrl),
  );

  const content = `
    <h2 class="email-heading" style="${EMAIL_STYLES.heading}">Your password was changed</h2>

    <p class="email-body-copy" style="${EMAIL_STYLES.paragraph}">
      ${escapeHtml(changedLine(params.changedAt))} ${LEAD}
    </p>

    <p class="email-body-copy" style="${EMAIL_STYLES.paragraph}">
      ${KEYS_NOTE}
    </p>
    ${sections(params).map(renderSectionHtml).join("")}

    <h2 class="email-heading" style="${EMAIL_STYLES.heading} font-size: 20px;">${NOT_YOU_TITLE}</h2>

    <p class="email-body-copy" style="${EMAIL_STYLES.paragraph}">
      ${NOT_YOU}
    </p>

    <table role="presentation" class="email-action-row" width="100%" cellpadding="0" cellspacing="0" border="0" style="${EMAIL_STYLES.actionRow}">
      <tr>
        <td align="center">
          <a class="email-action" href="${forgotPasswordUrl}" style="${EMAIL_STYLES.primaryAction}">Reset your password</a>
        </td>
      </tr>
    </table>
  `;

  return renderEmailWrapper({
    title: "Your password was changed - Beancount.io",
    productName: "Beancount.io",
    content,
  });
}

function renderSectionText(section: Section): string {
  const note = listNote(section.list, section.title);
  const lines = section.lines.map((line) => `- ${line.label}: ${line.detail}`);
  if (note) lines.push(note);
  return `${section.title}\n${lines.join("\n")}\n${section.action}: ${validateEmailUrl(section.url)}`;
}

export function renderPasswordChangedText(
  params: PasswordChangedParams,
): string {
  return `
Beancount.io
================

Your password was changed

${changedLine(params.changedAt)} ${LEAD}

${KEYS_NOTE}

${sections(params).map(renderSectionText).join("\n\n")}

${NOT_YOU_TITLE}
${NOT_YOU}
${validateEmailUrl(params.forgotPasswordUrl)}

--
Powered by Beancount.io
  `.trim();
}
