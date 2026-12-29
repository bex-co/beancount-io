import { EMAIL_STYLES } from "./email-theme";
import { escapeHtml, validateEmailUrl } from "../utils/url-validator";

/** A link in running text. `labelHtml` is markup: escape what someone typed. */
export function renderEmailLink(url: string, labelHtml: string): string {
  return `<a class="email-link" href="${escapeHtml(validateEmailUrl(url))}" style="${EMAIL_STYLES.link}">${labelHtml}</a>`;
}
