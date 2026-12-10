/** Query-string coercion shared by all route families (FastAPI-equivalent). */

import { BadUserInputError } from "@/shared/errors";

type QueryValue = string | string[] | undefined;

export function strQuery(value: QueryValue): string | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

/**
 * A query param the OpenAPI contract types as an integer (`page`, `limit`,
 * `offset`, `uid` and friends), refused — never coerced — when it is not
 * one. The Python service this one replaced let FastAPI validate these, so
 * `3.5`, `42abc` and `abc` never reached a handler; `parseInt` truncates the
 * first to `3`, reads the second's prefix as `42`, and reads the third as
 * `NaN`, which used to read as omitted. A sign passes through so the range
 * guards judge it (`-1` keeps their "positive/non-negative integer"
 * refusal); surrounding whitespace is FastAPI-compatible. Anything else —
 * fractions, affixes, hex, an empty string — is refused with 400, mirroring
 * the path-param twin {@link intPathParam} (#322).
 */
export function intQuery(value: QueryValue, name: string): number | undefined {
  const first = strQuery(value);
  if (first === undefined) return undefined;
  const text = first.trim();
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
