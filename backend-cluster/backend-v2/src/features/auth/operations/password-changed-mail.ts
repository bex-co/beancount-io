import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import { unwrapFavaResponse } from "@/foundation/fava";
import {
  readCurrentPermission,
  readLedgerCollaborators,
} from "@/features/ledger/operations/ledger-collaborators";
import { ownedLedgerRefs } from "@/features/ledger/operations/owned-ledgers";
import { isApiKeyLive } from "@/features/apikeys/service/api-key-service";
import { HOST_PAGE_MAX } from "@/shared/host-page";
import { logger } from "@/shared/logger";
import { parseLedgerId } from "@/shared/str";
import {
  longDate,
  longInstant,
  renderPasswordChangedHtml,
  renderPasswordChangedText,
  type PasswordChangedParams,
} from "@/shared/email-templates";
import { accessPages } from "../utils/deployment-copy";
import type { AccountMail } from "./account-notice";

const noticeLogger = logger.child({ module: "password-changed-mail" });

/** The most keys of one kind, or collaborators, the notice lists; the dashboard shows the rest. */
const MAX_LISTED = HOST_PAGE_MAX;

/** How many ledgers, or grants, are read from the ledger service at a time. */
const READS_AT_ONCE = 10;

/**
 * How long all the lists together may take. The auth-mail worker sends one
 * job at a time, so a slow database or ledger service must cost this notice
 * its list, never hold up the reset links queued behind it.
 */
const LISTING_DEADLINE_MS = 3_000;

export interface PasswordChangedMailDeps {
  models: Pick<IModels, "apiKey">;
  db: DbExecutor;
  favaClientFactory: Pick<IFavaClientFactory, "getApiContext">;
  /** The deployment's dashboard address. */
  dashboardUrl: string;
}

/**
 * What `read` lists, or null once it fails or `deadline` aborts: the notice is
 * sent without that list, and the log says `without` which.
 */
async function listBefore<T>(
  deadline: AbortSignal,
  userId: string,
  without: string,
  read: () => Promise<T>,
): Promise<T | null> {
  try {
    return await new Promise<T>((resolve, reject) => {
      const abort = () => reject(new Error("Listing deadline passed"));
      deadline.addEventListener("abort", abort, { once: true });
      read()
        .then(resolve, reject)
        .finally(() => deadline.removeEventListener("abort", abort));
    });
  } catch {
    noticeLogger.warn(`Password-changed notice sent without ${without}`, {
      userId,
    });
    return null;
  }
}

/** The API keys that still authenticate, newest first. */
async function readApiKeys(
  deps: PasswordChangedMailDeps,
  userId: string,
  now: Date,
): Promise<NonNullable<PasswordChangedParams["apiKeys"]>> {
  const live = (await deps.models.apiKey.listByUserId(deps.db, userId)).filter(
    (key) => isApiKeyLive(key, now),
  );
  return {
    keys: live.slice(0, MAX_LISTED).map((key) => ({
      name: key.name,
      createdAt: longDate(key.createdAt),
      lastUsedAt: key.lastUsedAt ? longDate(key.lastUsedAt) : undefined,
    })),
    truncated: live.length > MAX_LISTED,
  };
}

/** The account's SSH keys, as the Git host lists them. */
async function readSshKeys(
  deps: PasswordChangedMailDeps,
  userId: string,
  signal: AbortSignal,
): Promise<NonNullable<PasswordChangedParams["sshKeys"]>> {
  const { favaApiClient } = await deps.favaClientFactory.getApiContext(userId);
  const keys = await unwrapFavaResponse(
    favaApiClient.keys.listPublicKeys(
      { page: 1, limit: MAX_LISTED },
      // Ends the request too, not just the wait for it.
      { signal },
    ),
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
    truncated: keys.length >= MAX_LISTED,
  };
}

/** `read` for each item, a few at a time, until one fails or `signal` aborts. */
async function readEach<T, R>(
  items: T[],
  signal: AbortSignal,
  read: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let at = 0; at < items.length; at += READS_AT_ONCE) {
    signal.throwIfAborted();
    const batch = items.slice(at, at + READS_AT_ONCE);
    results.push(...(await Promise.all(batch.map(read))));
  }
  return results;
}

/** Who else can open the account's ledgers, ledger by ledger. */
async function readCollaborators(
  deps: PasswordChangedMailDeps,
  userId: string,
  signal: AbortSignal,
): Promise<NonNullable<PasswordChangedParams["collaborators"]>> {
  const { favaApiClient, favaUser } =
    await deps.favaClientFactory.getApiContext(userId);
  const owned = await ownedLedgerRefs(favaApiClient, favaUser.username, {
    signal,
  });
  const grants = (
    await readEach(owned, signal, async ({ ledgerId }) => {
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      const people = await readLedgerCollaborators(
        favaApiClient,
        ledgerOwner,
        ledgerName,
        { signal },
      );
      return people.map(({ login }) => ({ ledgerId, username: login ?? "" }));
    })
  ).flat();
  const listed = await readEach(
    grants.slice(0, MAX_LISTED),
    signal,
    async ({ ledgerId, username }) => {
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      // Someone listed without their permission beats a list left out.
      const permission = await readCurrentPermission(
        favaApiClient,
        ledgerOwner,
        ledgerName,
        username,
        { signal },
      );
      return { ledgerId, username, permission: permission ?? undefined };
    },
  );
  const { ledgerSettingsUrl } = accessPages(deps.dashboardUrl);
  return {
    ledgers: [...new Set(listed.map(({ ledgerId }) => ledgerId))].map(
      (ledgerId) => ({
        ledgerId,
        collaborators: listed.filter((grant) => grant.ledgerId === ledgerId),
        settingsUrl: ledgerSettingsUrl(ledgerId),
      }),
    ),
    unlisted: grants.length - listed.length,
  };
}

/**
 * The mail telling the account's address that its password was just changed,
 * listing the API keys, SSH keys and collaborators that survive a reset, so
 * whoever did not make the change can remove them. A list that cannot be read
 * in time is left out, never the mail.
 */
export async function composePasswordChangedMail(
  deps: PasswordChangedMailDeps,
  user: { id: string; email: string },
  changedAt: Date,
): Promise<AccountMail> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), LISTING_DEADLINE_MS);
  const { signal } = deadline;
  const [apiKeys, sshKeys, collaborators] = await Promise.all([
    listBefore(signal, user.id, "its API keys", () =>
      readApiKeys(deps, user.id, changedAt),
    ),
    listBefore(signal, user.id, "its SSH keys", () =>
      readSshKeys(deps, user.id, signal),
    ),
    listBefore(signal, user.id, "collaborators", () =>
      readCollaborators(deps, user.id, signal),
    ),
  ]).finally(() => clearTimeout(timer));
  const { apiKeysUrl, sshKeysUrl, forgotPasswordUrl } = accessPages(
    deps.dashboardUrl,
  );
  const params: PasswordChangedParams = {
    changedAt: longInstant(changedAt),
    apiKeys,
    sshKeys,
    collaborators,
    apiKeysUrl,
    sshKeysUrl,
    forgotPasswordUrl,
  };
  return {
    to: user.email,
    subject: "Your Beancount.io password was changed",
    html: renderPasswordChangedHtml(params),
    text: renderPasswordChangedText(params),
  };
}
