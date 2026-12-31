import type { AppConfig } from "@/config/config";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { IJwtModel } from "@/features/auth/data/jwt-model";
import { isMobileOAuthClient } from "@/features/oauth/utils/oauth-config";
import type { IModels } from "@/foundation/models";
import type { Identity } from "@/server/api/identity";
import { logger } from "@/shared/logger";
import {
  accessAddedEmailSubject,
  renderAccessAddedHtml,
  renderAccessAddedText,
  type AccessAddedParams,
  type AddedAccess,
} from "@/shared/email-templates";
import { accessPages } from "../utils/deployment-copy";
import { queueAccountNotice, type AccountMail } from "./account-notice";

const noticeLogger = logger.child({ module: "access-added-mail" });

/** What a queued notice remembers. It names accounts by ID, never by address. */
export interface AccessNotice extends Pick<
  AccessAddedParams,
  "access" | "addedAt" | "addedWith" | "last"
> {
  /** The account it is mailed to: the key's or the ledger's owner. */
  userId: string;
  /** The account that added it, often the same one. */
  addedByUserId: string;
}

/**
 * Tells an account's owner by mail that lasting access was just added. Call it
 * once the action has succeeded: it returns at once and never throws, so a
 * mail that cannot be queued neither delays nor fails the action.
 */
export type NotifyAccessAdded = (
  identity: Identity,
  ownerUserId: string,
  access: AddedAccess,
) => void;

function credentialName(
  identity: Identity,
  jwt: Pick<IJwtModel, "isCliSession">,
): string {
  switch (identity.method) {
    case "session":
      return jwt.isCliSession(identity)
        ? "a CLI sign-in (bea)"
        : "a browser sign-in";
    case "apikey":
      return "an API key";
    case "oauth":
      return isMobileOAuthClient(identity.oauthClientId)
        ? "the mobile app"
        : "a connected app";
    case "system":
      return "Beancount.io";
  }
}

export function accessAddedNotifier(deps: {
  config: Pick<AppConfig, "dashboard" | "env" | "sendGrid">;
  jwt: Pick<IJwtModel, "isCliSession">;
  enqueue: (notice: AccessNotice) => Promise<void>;
}): NotifyAccessAdded {
  return (identity, ownerUserId, access) => {
    const notice: AccessNotice = {
      userId: ownerUserId,
      addedByUserId: identity.userId,
      access,
      addedAt: Date.now(),
      addedWith: credentialName(identity, deps.jwt),
    };
    queueAccountNotice(
      deps.config,
      () => deps.enqueue(notice),
      () =>
        noticeLogger.warn("Access notice not queued", {
          userId: ownerUserId,
          kind: access.kind,
        }),
    );
  };
}

/** The mail for a queued notice, or null when its account is gone. */
export async function composeAccessAddedMail(
  deps: { models: Pick<IModels, "user">; db: DbExecutor; dashboardUrl: string },
  { userId, addedByUserId, ...notice }: AccessNotice,
): Promise<AccountMail | null> {
  const account = (id: string) => deps.models.user.getById(deps.db, id);
  const owner = await account(userId);
  if (!owner) return null;
  const addedBy =
    addedByUserId === userId
      ? undefined
      : (await account(addedByUserId))?.ledger_username;
  const { ledgerSettingsUrl, ...pages } = accessPages(deps.dashboardUrl);
  const { access } = notice;
  let reviewUrl = pages.sshKeysUrl;
  if (access.kind === "api-key") reviewUrl = pages.apiKeysUrl;
  if (access.kind === "collaborator")
    reviewUrl = ledgerSettingsUrl(access.ledgerId);
  const params: AccessAddedParams = { ...notice, ...pages, addedBy, reviewUrl };
  return {
    to: owner.email,
    subject: accessAddedEmailSubject(access),
    html: renderAccessAddedHtml(params),
    text: renderAccessAddedText(params),
  };
}
