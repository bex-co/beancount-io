/** Query-string coercion shared by all route families (FastAPI-equivalent). */

import { BadUserInputError } from "@/shared/errors";

type QueryValue = string | string[] | undefined;

export function strQuery(value: QueryValue): string | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

/**
 * An integer query param (`page`, `limit`, `offset`, `uid`, …), refused —
 * never coerced — when it is not one. The OpenAPI contract types every one
 * of these as `integer`, and the retired Python service's FastAPI schema
 * refused the rest with 422 before they reached a handler. `parseInt`
 * truncates `2.5` to `2` and reads `10abc` as `10`, while `abc` becomes
 * `NaN`: today's code answers the truncated page with a 200 for the first
 * two and silently drops the filter (or applies the default) for the third,
 * so the downstream `searchPage`/`journalPage` guards never see the fraction
 * they exist to refuse. An empty value counts as omitted, as before.
 */
export function intQuery(
  value: QueryValue,
  name = "value",
): number | undefined {
  const first = strQuery(value);
  if (first === undefined) return undefined;
  const text = first.trim();
  if (text === "") return undefined;
  if (!/^[+-]?\d+$/.test(text)) {
    throw new BadUserInputError(`${name} must be an integer`, name);
  }
  return Number(text);
}

export function boolQuery(value: QueryValue): boolean | undefined {
  const first = strQuery(value);
  if (first === undefined) return undefined;
  return first === "true" || first === "1";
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
