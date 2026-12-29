import {
  renderFactHtml,
  renderFactText,
  singleLine,
  type EmailFact,
} from "../components/email-fact";
import { renderEmailLink } from "../components/email-link";
import { renderEmailWrapper } from "../components/email-wrapper";
import { EMAIL_STYLES } from "../components/email-theme";
import { longDate, longInstant } from "../utils/mail-dates";
import { escapeHtml, validateEmailUrl } from "../utils/url-validator";

/** Access that outlives the sign-in that added it. Never a key's secret. */
export type AddedAccess =
  | { kind: "ssh-key"; title: string; fingerprint: string }
  | {
      kind: "api-key";
      name: string;
      scopes: readonly string[];
      /** The one ledger the key is confined to; absent when it is not. */
      ledgerId?: string;
      /** Epoch ms; absent when the key never expires. */
      expiresAt?: number;
    }
  | {
      kind: "collaborator";
      ledgerId: string;
      collaborator: string;
      permission: string;
      /** What they held before; absent for someone who had no access. */
      previousPermission?: string;
    };

export interface AccessAddedParams {
  access: AddedAccess;
  /** Epoch ms. */
  addedAt: number;
  /** The credential that added it: "a browser sign-in". */
  addedWith: string;
  /** Username of whoever added it, when that is not the reader. */
  addedBy?: string;
  /** Whether more access can now be added for a while without a mail. */
  last?: boolean;
  /** Where this access is listed and removed. */
  reviewUrl: string;
  apiKeysUrl: string;
  sshKeysUrl: string;
  /** Where a password reset starts, for someone who did not add it. */
  forgotPasswordUrl: string;
}

interface Copy {
  subject: string;
  heading: string;
  lead: string;
  facts: EmailFact[];
  action: string;
}

function copy(access: AddedAccess): Copy {
  switch (access.kind) {
    case "ssh-key":
      return {
        subject: "An SSH key was added to your Beancount.io account",
        heading: "An SSH key was added",
        lead: "It can read and change every ledger you can, until you remove it.",
        facts: [
          { label: "Title", value: access.title },
          { label: "Fingerprint", value: access.fingerprint },
        ],
        action: "Review or remove SSH keys",
      };
    case "api-key":
      return {
        subject: "An API key was created on your Beancount.io account",
        heading: "An API key was created",
        lead:
          access.expiresAt === undefined
            ? "It works until you revoke it."
            : "It works until it expires or you revoke it.",
        facts: [
          { label: "Name", value: access.name },
          { label: "Scopes", value: access.scopes.join(", ") },
          {
            label: "Ledger",
            value: access.ledgerId ?? "every ledger you can open",
          },
          {
            label: "Expires",
            value:
              access.expiresAt === undefined
                ? "never"
                : longDate(new Date(access.expiresAt)),
          },
        ],
        action: "Review or revoke API keys",
      };
    case "collaborator":
      return {
        subject: "Someone was given access to your Beancount.io ledger",
        heading: "Someone was given access to your ledger",
        lead: "They keep it until you remove them.",
        facts: [
          { label: "Ledger", value: access.ledgerId },
          { label: "Collaborator", value: access.collaborator },
          {
            label: "Access",
            value: access.previousPermission
              ? `${access.permission} (was ${access.previousPermission})`
              : access.permission,
          },
        ],
        action: "Review or remove collaborators",
      };
  }
}

function addedFact(params: AccessAddedParams): EmailFact {
  const by = params.addedBy ? ` by ${params.addedBy}` : "";
  return {
    label: "Added",
    value: `${longInstant(new Date(params.addedAt))}${by}, with ${params.addedWith}`,
  };
}

const EXPECTED = "If you expected this, there is nothing to do.";
const NOT_EXPECTED_TITLE = "Didn't expect this?";
const LAST =
  "This is the last of these mails for up to an hour, because many were sent in a row. Until then, check your API keys, your SSH keys and each ledger's collaborators yourself.";

/** What to do about access the reader did not want, as HTML or as text. */
function notExpected(
  params: AccessAddedParams,
  name: (typed: string) => string,
  link: (url: string, label: string) => string,
): string {
  if (params.addedBy)
    return `Remove them on the page below. ${name(params.addedBy)} could add them as an admin of this ledger, which you can change there too.`;
  return `Remove this access on the page below, then ${link(params.forgotPasswordUrl, "reset your password")}, which signs out every browser, app and connection. ${link(params.apiKeysUrl, "API keys")} and ${link(params.sshKeysUrl, "SSH keys")} keep working after a reset, so check those too.`;
}

export function accessAddedEmailSubject(access: AddedAccess): string {
  return copy(access).subject;
}

export function renderAccessAddedHtml(params: AccessAddedParams): string {
  const text = copy(params.access);
  const paragraph = (html: string) => `
    <p class="email-body-copy" style="${EMAIL_STYLES.paragraph}">
      ${html}
    </p>`;
  const content = `
    <h2 class="email-heading" style="${EMAIL_STYLES.heading}">${text.heading}</h2>
    ${paragraph(`${text.lead} ${EXPECTED}`)}

    <div class="email-callout" style="${EMAIL_STYLES.callout}">
      ${[...text.facts, addedFact(params)].map(renderFactHtml).join("")}
    </div>
    ${params.last ? paragraph(escapeHtml(LAST)) : ""}

    <h2 class="email-heading" style="${EMAIL_STYLES.heading} font-size: 20px;">${NOT_EXPECTED_TITLE}</h2>
    ${paragraph(notExpected(params, escapeHtml, renderEmailLink))}

    <table role="presentation" class="email-action-row" width="100%" cellpadding="0" cellspacing="0" border="0" style="${EMAIL_STYLES.actionRow}">
      <tr>
        <td align="center">
          <a class="email-action" href="${escapeHtml(validateEmailUrl(params.reviewUrl))}" style="${EMAIL_STYLES.primaryAction}">${text.action}</a>
        </td>
      </tr>
    </table>
  `;

  return renderEmailWrapper({
    title: `${text.heading} - Beancount.io`,
    productName: "Beancount.io",
    content,
  });
}

export function renderAccessAddedText(params: AccessAddedParams): string {
  const text = copy(params.access);
  const pages = [
    `${text.action}: ${validateEmailUrl(params.reviewUrl)}`,
    // Only someone whose own account added it needs the rest.
    ...(params.addedBy
      ? []
      : [
          `Reset your password: ${validateEmailUrl(params.forgotPasswordUrl)}`,
          `Check your API keys: ${validateEmailUrl(params.apiKeysUrl)}`,
          `Check your SSH keys: ${validateEmailUrl(params.sshKeysUrl)}`,
        ]),
  ];
  return `
Beancount.io
================

${text.heading}

${text.lead} ${EXPECTED}

${[...text.facts, addedFact(params)].map(renderFactText).join("\n")}
${params.last ? `\n${LAST}\n` : ""}
${NOT_EXPECTED_TITLE}
${notExpected(params, singleLine, (_url, label) => label)}

${pages.join("\n")}

--
Powered by Beancount.io
  `.trim();
}
