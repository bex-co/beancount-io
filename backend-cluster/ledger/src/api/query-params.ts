/** Query-string coercion shared by all route families (FastAPI-equivalent). */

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
