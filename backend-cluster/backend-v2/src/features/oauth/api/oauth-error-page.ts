import { errors } from "oidc-provider";
import type { ErrorOut } from "oidc-provider";
import { escapeHtml } from "@/shared/email-templates/utils/url-validator";

interface OAuthErrorPageInput {
  /** What oidc-provider would have shown; `state` comes from the request. */
  out: ErrorOut;
  error: Error;
  /** The request's `client_id`, exactly as sent. */
  clientId: unknown;
  /** The client is one this server lists, whatever went wrong this time. */
  clientIsListed: boolean;
  apiKeysUrl: string;
}

/** What went wrong and what the person can do about it, as trusted HTML. */
function advice({
  out,
  error,
  clientId,
  clientIsListed,
  apiKeysUrl,
}: OAuthErrorPageInput): { heading: string; body: string } {
  if (error instanceof errors.SessionNotFound) {
    return {
      heading: "This authorization request has expired",
      body: "<p>Go back to the app you were connecting and connect again.</p>",
    };
  }
  // `invalid_client` for a listed app means its document could not be read this
  // time, so the person is told to start again.
  if (out.error === "invalid_client" && !clientIsListed) {
    // An id that is no document's address may be a registration that expired
    // before anyone approved it. The app registers again when it is re-added.
    const isDocument =
      typeof clientId === "string" &&
      URL.parse(clientId)?.protocol === "https:";
    const addAgain = isDocument
      ? ""
      : `<p>If you added Beancount.io to this app earlier, remove it there and add it again.</p>
      `;
    return {
      heading: "This app can't sign in to Beancount.io this way",
      body: `${addAgain}<p>Beancount.io does not accept the way this app identifies itself. If the app can send an API key, create a personal access token and use that instead.</p>
      <p><a href="${escapeHtml(apiKeysUrl)}">Create a personal access token</a></p>`,
    };
  }
  return {
    heading: "This request can't be completed",
    body: "<p>Go back to the app you were connecting and start again.</p>",
  };
}

/**
 * The page a person sees when an authorization fails and the error may not be
 * sent to the app: its client or redirect URI is not accepted, or the request
 * is gone. The app hears nothing, so this page alone says what to do next.
 *
 * Anyone can choose the request's values, so each one is escaped, and the page
 * loads nothing: no script, font, image or stylesheet.
 */
export function renderOAuthErrorPage(input: OAuthErrorPageInput): string {
  const { heading, body } = advice(input);
  const details = Object.entries({
    error: input.out.error,
    error_description: input.out.error_description,
    client_id: input.clientId,
    state: input.out.state,
  })
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(([name, value]) => `<div>${name}: ${escapeHtml(value)}</div>`)
    .join("\n        ");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${heading} · Beancount.io</title>
    <style>
      :root { color-scheme: light dark; }
      body { margin: 0; padding: 3rem 1rem; font: 1rem/1.5 system-ui, sans-serif; }
      main { max-width: 28rem; margin: 0 auto; }
      h1 { font-size: 1.375rem; line-height: 1.3; }
      footer { margin-top: 2rem; font-size: 0.8125rem; opacity: 0.75; overflow-wrap: anywhere; }
    </style>
  </head>
  <body>
    <main>
      <div>Beancount.io</div>
      <h1>${heading}</h1>
      ${body}
      <footer>
        ${details}
      </footer>
    </main>
  </body>
</html>`;
}
