import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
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

/**
 * How long both key lists together may take. The auth-mail worker sends one
 * job at a time, so a slow database or ledger service must cost this notice
 * its list, never hold up the reset links queued behind it.
 */
const KEY_LISTING_DEADLINE_MS = 3_000;

export interface PasswordChangedMailDeps {
  models: Pick<IModels, "apiKey">;
  db: DbExecutor;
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

/** Settles with `work`, or rejects once `deadline` aborts, whichever is first. */
function beforeDeadline<T>(
  work: Promise<T>,
  deadline: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new Error("Key listing deadline passed"));
    if (deadline.aborted) return abort();
    deadline.addEventListener("abort", abort, { once: true });
    work
      .then(resolve, reject)
      .finally(() => deadline.removeEventListener("abort", abort));
  });
}

/** The API keys that still authenticate, newest first. */
async function listApiKeys(
  deps: PasswordChangedMailDeps,
  userId: string,
  now: Date,
  deadline: AbortSignal,
): Promise<PasswordChangedParams["apiKeys"]> {
  try {
    const live = (
      await beforeDeadline(
        deps.models.apiKey.listByUserId(deps.db, userId),
        deadline,
      )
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
  deadline: AbortSignal,
): Promise<PasswordChangedParams["sshKeys"]> {
  try {
    const keys = await beforeDeadline(
      (async () => {
        const { favaApiClient } =
          await deps.favaClientFactory.getApiContext(userId);
        return unwrapFavaResponse(
          favaApiClient.keys.listPublicKeys(
            { page: 1, limit: MAX_LISTED_KEYS },
            // Ends the request too, not just the wait for it.
            { signal: deadline },
          ),
          "list public keys",
        );
      })(),
      deadline,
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

export interface PasswordChangedMail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * The mail telling the account's address that its password was just changed,
 * listing the API keys and SSH keys that survive a reset, so whoever did not
 * make the change can revoke them. A list that cannot be read in time is left
 * out, never the mail.
 */
export async function composePasswordChangedMail(
  deps: PasswordChangedMailDeps,
  user: { id: string; email: string },
  changedAt: Date,
): Promise<PasswordChangedMail> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), KEY_LISTING_DEADLINE_MS);
  const [apiKeys, sshKeys] = await Promise.all([
    listApiKeys(deps, user.id, changedAt, deadline.signal),
    listSshKeys(deps, user.id, deadline.signal),
  ]).finally(() => clearTimeout(timer));
  const params: PasswordChangedParams = {
    changedAt: longInstant(changedAt),
    apiKeys,
    sshKeys,
    apiKeysUrl: `${deps.dashboardUrl}/settings/api-keys`,
    sshKeysUrl: `${deps.dashboardUrl}/settings/ssh-keys`,
    forgotPasswordUrl: `${deps.dashboardUrl}/auth/forgot-password`,
  };
  return {
    to: user.email,
    subject: "Your Beancount.io password was changed",
    html: renderPasswordChangedHtml(params),
    text: renderPasswordChangedText(params),
  };
}
