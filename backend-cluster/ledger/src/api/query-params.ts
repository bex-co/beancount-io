/** Query-string coercion shared by all route families (FastAPI-equivalent). */

import type Router from "@koa/router";
import { BadUserInputError } from "@/shared/errors";

type QueryValue = string | string[] | undefined;

export function strQuery(value: QueryValue): string | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export function intQuery(value: QueryValue): number | undefined {
  const first = strQuery(value);
  if (first === undefined) return undefined;
  const parsed = parseInt(first, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

export function boolQuery(value: QueryValue): boolean | undefined {
  const first = strQuery(value);
  if (first === undefined) return undefined;
  return first === "true" || first === "1";
}

/**
 * Letters, digits, dots, underscores and hyphens, and not `.` or `..`: every
 * Gitea login fits (Gitea allows no other character), and backend-v2, the
 * only caller, holds owners and collaborators to this same rule
 * (`LEDGER_OWNER_PATTERN`) and otherwise sends a stored or Gitea-reported
 * login. No length limit, as backend-v2 sets none.
 */
const USERNAME_SEGMENT_RE = /^(?!\.\.?$)[A-Za-z0-9_.-]+$/u;

/**
 * A path param naming an account (`:owner`, `:collaborator`, `:username`),
 * refused when it cannot be one, so a `/`, `?`, `#` or dot segment never
 * reaches Gitea, even as an encoded segment. The name is returned unchanged.
 */
export function usernamePathParam(value: string, name: string): string {
  if (!USERNAME_SEGMENT_RE.test(value)) {
    throw new BadUserInputError(
      `${name} must be a username: letters, digits, dots, underscores, or hyphens, and not . or ..`,
      name,
    );
  }
  return value;
}

/**
 * `.`, `..`, or anything holding a `/` or `\`. No repository is named so:
 * Gitea allows only letters, digits, `_`, `-` and `.` and reserves `.` and
 * `..`. Encoding leaves a dot segment as it is, so the request URL would drop
 * or climb a segment before it reached Gitea.
 */
const UNSAFE_REPO_NAME_RE = /^\.\.?$|[/\\]/u;

/**
 * A path param naming a ledger (`:repo_name`), refused only when it matches
 * {@link UNSAFE_REPO_NAME_RE}. Every other name passes unchanged: backend-v2
 * creates and addresses names in `[a-z0-9_-]`, and a wider name Gitea holds
 * (capitals, dots) is still served.
 */
export function repoNamePathParam(value: string, name: string): string {
  if (UNSAFE_REPO_NAME_RE.test(value)) {
    throw new BadUserInputError(
      `${name} must be a ledger name: not . or .., and without / or \\`,
      name,
    );
  }
  return value;
}

/**
 * Holds `:owner` to {@link usernamePathParam} and `:repo_name` to
 * {@link repoNamePathParam} on every route of `router`, including routes
 * registered after this call. The check runs before the route's own
 * middleware (authentication included), so a refused name is a 400 before
 * any Gitea request.
 */
export function validateLedgerPathParams(router: Router): void {
  router.param("owner", (value, _ctx, next) => {
    usernamePathParam(value, "owner");
    return next();
  });
  router.param("repo_name", (value, _ctx, next) => {
    repoNamePathParam(value, "repo_name");
    return next();
  });
}

/**
 * A path param the OpenAPI contract types as an integer (`/keys/{key_id}`,
 * `/admin/ledgers/{id}`), refused — never coerced — when it is not one. The
 * Python service this one replaced let FastAPI validate these, so `3.5` and
 * `abc` never reached Gitea; `parseInt` truncates the first to `3` (a
 * fractional id fetched — or deleted — another key, as backend-v2's
 * `assertKeyId` twin documents) and reads the second as `NaN`. Gitea ids
 * start at 1, so zero is refused with the rest.
 */
export function intPathParam(value: string, name: string): number {
  if (!/^\d+$/.test(value)) {
    throw new BadUserInputError(`${name} must be a positive integer`, name);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new BadUserInputError(`${name} must be a positive integer`, name);
  }
  return parsed;
}
