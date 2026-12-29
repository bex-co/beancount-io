import {
  renderFactHtml,
  renderFactText,
  type EmailFact,
} from "../components/email-fact";
import { renderEmailLink } from "../components/email-link";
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

/** A ledger the reader owns, and who else can open it. */
interface PasswordChangedLedger {
  /** "alice/books" */
  ledgerId: string;
  /** The permission is absent when the Git host did not say. */
  collaborators: { username: string; permission?: string }[];
  /** Dashboard page where its collaborators are removed. */
  settingsUrl: string;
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
  /**
   * The reader's ledgers that have collaborators, or null when they could not
   * be read. `unlisted` counts the collaborators left out of a long list.
   */
  collaborators: { ledgers: PasswordChangedLedger[]; unlisted: number } | null;
  /** Dashboard page where API keys are revoked. */
  apiKeysUrl: string;
  /** Dashboard page where SSH keys are removed. */
  sshKeysUrl: string;
  /** Where a new password reset starts, for someone who did not make this change. */
  forgotPasswordUrl: string;
}

const LEAD =
  "Every browser, app and connection that was signed in to your account has been signed out.";
const NOT_YOU_TITLE = "Didn't change your password?";

/** What survives the change, and what to do about it if someone else made it. */
function accessCopy({ collaborators }: PasswordChangedParams): {
  note: string;
  notYou: string;
} {
  if (collaborators?.ledgers.length) {
    return {
      note: "API keys, SSH keys and the people you share ledgers with keep their access after a password change. Check that you recognize each one below.",
      notYou:
        "Reset it again right away, then remove any API key, SSH key or collaborator you don't recognize.",
    };
  }
  const note =
    "API keys and SSH keys keep working after a password change. Check that you recognize each one below.";
  return {
    note: collaborators
      ? note
      : `${note} People you share a ledger with keep their access too: check them in that ledger's settings.`,
    notYou:
      "Reset it again right away, then revoke any API key or SSH key you don't recognize.",
  };
}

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
  title: string;
  lines: EmailFact[];
  note: string | null;
  /** The page that lists them all; absent when each line has its own. */
  page?: { url: string; action: string };
}

function sections(params: PasswordChangedParams): Section[] {
  const keys: Section[] = [
    {
      title: "API keys",
      lines: (params.apiKeys?.keys ?? []).map((key) => ({
        label: key.name,
        value: apiKeyLine(key),
      })),
      note: listNote(params.apiKeys, "API keys"),
      page: { url: params.apiKeysUrl, action: "Review or revoke API keys" },
    },
    {
      title: "SSH keys",
      lines: (params.sshKeys?.keys ?? []).map((key) => ({
        label: key.title,
        value: sshKeyLine(key),
      })),
      note: listNote(params.sshKeys, "SSH keys"),
      page: { url: params.sshKeysUrl, action: "Review or remove SSH keys" },
    },
  ];
  const { ledgers = [], unlisted = 0 } = params.collaborators ?? {};
  if (ledgers.length === 0) return keys;
  return [
    ...keys,
    {
      title: "Collaborators",
      lines: ledgers.map((ledger) => ({
        label: ledger.ledgerId,
        value: ledger.collaborators
          .map(({ username, permission }) =>
            permission ? `${username} (${permission})` : username,
          )
          .join(", "),
        url: ledger.settingsUrl,
      })),
      note:
        unlisted > 0
          ? `${unlisted} more not shown. Check the settings of every ledger you share, including any not listed here.`
          : "Open a ledger to review or remove its collaborators.",
    },
  ];
}

function renderSectionHtml({ title, lines, note, page }: Section): string {
  return `
    <div class="email-callout" style="${EMAIL_STYLES.callout}">
      <p class="email-callout-title" style="${EMAIL_STYLES.calloutTitle}">
        ${title}
      </p>
      ${lines.map(renderFactHtml).join("")}
      ${note ? `<p class="email-muted" style="margin: 0 0 6px; ${EMAIL_STYLES.mutedText}">${escapeHtml(note)}</p>` : ""}
      ${
        page
          ? `<p class="email-muted" style="margin: 8px 0 0; ${EMAIL_STYLES.mutedText}">
        ${renderEmailLink(page.url, page.action)}
      </p>`
          : ""
      }
    </div>`;
}

export function renderPasswordChangedHtml(
  params: PasswordChangedParams,
): string {
  const forgotPasswordUrl = escapeHtml(
    validateEmailUrl(params.forgotPasswordUrl),
  );
  const { note, notYou } = accessCopy(params);

  const content = `
    <h2 class="email-heading" style="${EMAIL_STYLES.heading}">Your password was changed</h2>

    <p class="email-body-copy" style="${EMAIL_STYLES.paragraph}">
      ${escapeHtml(changedLine(params.changedAt))} ${LEAD}
    </p>

    <p class="email-body-copy" style="${EMAIL_STYLES.paragraph}">
      ${note}
    </p>
    ${sections(params).map(renderSectionHtml).join("")}

    <h2 class="email-heading" style="${EMAIL_STYLES.heading} font-size: 20px;">${NOT_YOU_TITLE}</h2>

    <p class="email-body-copy" style="${EMAIL_STYLES.paragraph}">
      ${notYou}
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

function renderSectionText({ title, lines, note, page }: Section): string {
  return [
    title,
    ...lines.map(renderFactText),
    ...(note ? [note] : []),
    ...(page ? [`${page.action}: ${validateEmailUrl(page.url)}`] : []),
  ].join("\n");
}

export function renderPasswordChangedText(
  params: PasswordChangedParams,
): string {
  const { note, notYou } = accessCopy(params);
  return `
Beancount.io
================

Your password was changed

${changedLine(params.changedAt)} ${LEAD}

${note}

${sections(params).map(renderSectionText).join("\n\n")}

${NOT_YOU_TITLE}
${notYou}
${validateEmailUrl(params.forgotPasswordUrl)}

--
Powered by Beancount.io
  `.trim();
}
