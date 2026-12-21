import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import type { ISendGrid } from "@/foundation/sendgrid";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import { unwrapFavaResponse } from "@/foundation/fava";
import { isApiKeyLive } from "@/features/apikeys/service/api-key-service";
import { HOST_PAGE_MAX } from "@/shared/host-page";
import { logger } from "@/shared/logger";
import {
  renderPasswordChangedHtml,
  renderPasswordChangedText,
  type PasswordChangedParams,
} from "@/shared/email-templates";

const noticeLogger = logger.child({ module: "password-changed-mail" });

/** The most keys of one kind the notice lists; the dashboard shows the rest. */
const MAX_LISTED_KEYS = HOST_PAGE_MAX;

export interface PasswordChangedMailDeps {
  models: Pick<IModels, "apiKey">;
  db: DbExecutor;
  sendgrid: ISendGrid;
  favaClientFactory: Pick<IFavaClientFactory, "getApiContext">;
  /** The deployment's dashboard address, without a trailing slash. */
  dashboardUrl: string;
}

/** "October 17, 2027"; stored instants are UTC. */
function longDate(at: Date): string {
  return at.toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
}

/** "December 21, 2026 at 14:03 UTC" */
function longInstant(at: Date): string {
  const hh = String(at.getUTCHours()).padStart(2, "0");
  const mm = String(at.getUTCMinutes()).padStart(2, "0");
  return `${longDate(at)} at ${hh}:${mm} UTC`;
}

/** The API keys that still authenticate, newest first. */
async function listApiKeys(
  deps: PasswordChangedMailDeps,
  userId: string,
  now: Date,
): Promise<PasswordChangedParams["apiKeys"]> {
  try {
    const live = (
      await deps.models.apiKey.listByUserId(deps.db, userId)
    ).filter((key) => isApiKeyLive(key, now));
    return {
      keys: live.slice(0, MAX_LISTED_KEYS).map((key) => ({
        name: key.name,
        createdAt: longDate(key.createdAt),
        lastUsedAt: key.lastUsedAt ? longDate(key.lastUsedAt) : undefined,
      })),
      truncated: live.length > MAX_LISTED_KEYS,
    };
  } catch {
    noticeLogger.warn("Password-changed notice sent without its API keys", {
      userId,
    });
    return null;
  }
}

/** The account's SSH keys, as the Git host lists them. */
async function listSshKeys(
  deps: PasswordChangedMailDeps,
  userId: string,
): Promise<PasswordChangedParams["sshKeys"]> {
  try {
    const { favaApiClient } =
      await deps.favaClientFactory.getApiContext(userId);
    const keys = await unwrapFavaResponse(
      favaApiClient.keys.listPublicKeys({ page: 1, limit: MAX_LISTED_KEYS }),
      "list public keys",
    );
    return {
      keys: keys.map((key) => {
        const created = new Date(key.created_at);
        return {
          title: key.title,
          fingerprint: key.fingerprint,
          createdAt: Number.isNaN(created.getTime())
            ? undefined
            : longDate(created),
        };
      }),
      // A full page may have more behind it.
      truncated: keys.length >= MAX_LISTED_KEYS,
    };
  } catch {
    noticeLogger.warn("Password-changed notice sent without its SSH keys", {
      userId,
    });
    return null;
  }
}

/**
 * Tell the account's address that its password was just changed, listing
 * the API keys and SSH keys that survive a reset, so whoever did not make the
 * change can revoke them. A list that cannot be read is left out, never the
 * mail; a failed send rejects for the caller to log.
 */
export async function sendPasswordChangedMail(
  deps: PasswordChangedMailDeps,
  user: { id: string; email: string },
  changedAt: Date,
): Promise<void> {
  const [apiKeys, sshKeys] = await Promise.all([
    listApiKeys(deps, user.id, changedAt),
    listSshKeys(deps, user.id),
  ]);
  const params: PasswordChangedParams = {
    changedAt: longInstant(changedAt),
    apiKeys,
    sshKeys,
    apiKeysUrl: `${deps.dashboardUrl}/settings/api-keys`,
    sshKeysUrl: `${deps.dashboardUrl}/settings/ssh-keys`,
    forgotPasswordUrl: `${deps.dashboardUrl}/auth/forgot-password`,
  };
  await deps.sendgrid.sendMail({
    to: user.email,
    subject: "Your Beancount.io password was changed",
    html: renderPasswordChangedHtml(params),
    text: renderPasswordChangedText(params),
  });
}
