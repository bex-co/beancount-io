import type { Repository } from "../client/gitea-api";
import { logger } from "@/shared/logger";
import { describeFailure, type GitTransport } from "./directive-limit-gate";

const log = logger.child({ module: "push-permission" });

/**
 * How long Gitea may take to say whether the caller may push. Longer than
 * `GATE_TIMEOUT_MS`: a gate that gives up lets the push through, this one
 * refuses a push that a slow Gitea would have taken.
 */
const PUSH_CHECK_TIMEOUT_MS = 30_000;

/** Where a push is going, for the log. */
export interface PushPlace {
  owner: string;
  repo: string;
  transport: GitTransport;
}

/** Why a push was refused, as git shows it. */
export interface PushRefusalText {
  /** One line, for beside the ref in the report git prints. */
  reason: string;
  /** What happened and what to do, a line per line git prints. */
  explanation: string;
}

/**
 * Why a push may not go ahead: a status to turn the caller away with, as
 * Gitea would, or a refusal for git to print.
 */
export type PushDenial = { status: 401 | 403 | 404 } | PushRefusalText;

const READ_ONLY: PushRefusalText = {
  reason: "you can read this ledger but not push to it",
  explanation: [
    "Pushing needs write access to this ledger.",
    "Ask its owner to make you a collaborator who can write.",
  ].join("\n"),
};

const UNCHECKED: PushRefusalText = {
  reason: "could not check your access to this ledger, try again",
  explanation: "Nothing was pushed. Try again in a minute.",
};

/**
 * Asks Gitea whether the caller `authorization` signs in may push to a
 * ledger; null when they may.
 *
 * Gitea's answer to `info/refs?service=git-receive-pack` is no substitute: it
 * is 200 for anyone who may read, and Gitea refuses their push only once it
 * has all of it.
 *
 * Fails closed, unlike the limits: this is authorization, and a push needs the
 * same Gitea anyway.
 */
export async function checkPushPermission(
  giteaBaseUrl: string,
  authorization: string,
  place: PushPlace,
): Promise<PushDenial | null> {
  const { owner } = place;
  // A wiki has no API repository of its own: its ledger decides.
  const repo = place.repo.replace(/\.wiki$/, "");
  try {
    const response = await fetch(
      `${giteaBaseUrl}/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      {
        headers: { Authorization: authorization },
        // A renamed ledger's old name redirects, and a push cannot follow.
        redirect: "manual",
        signal: AbortSignal.timeout(PUSH_CHECK_TIMEOUT_MS),
      },
    );
    // Read whatever the status, so the connection can be used again.
    const body = await response.text();
    const { status } = response;
    if (status === 401 || status === 403 || status === 404) return { status };
    if (status >= 300 && status < 400) return { status: 404 };
    if (!response.ok) throw new Error(`HTTP ${status}`);
    const { permissions, archived } = JSON.parse(body) as Repository;
    if (typeof permissions?.push !== "boolean") {
      throw new Error("no permissions in the answer");
    }
    if (!permissions.push) return READ_ONLY;
    return archived ? { status: 403 } : null;
  } catch (err) {
    log.warn("push permission: could not ask Gitea, refused the push", {
      ...place,
      reason: describeFailure(err),
    });
    return UNCHECKED;
  }
}
