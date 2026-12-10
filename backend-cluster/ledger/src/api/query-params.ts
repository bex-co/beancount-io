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

/**
 * A query param the OpenAPI contract types as an integer (`page`, `limit`,
 * `offset`), refused — never coerced — when present but not one. `intQuery`'s
 * `parseInt` truncates fractions (`"2.5"` to `2`) and reads numeric prefixes
 * (`"42abc"` to `42`), the same defect class `intPathParam` refuses for path
 * params — so a guarded endpoint's range check never saw the value its docs
 * promise to refuse (`searchPage`, `journalPage`). Absent or empty stays
 * undefined so defaults apply; a leading `-` is kept so negatives reach the
 * range guard and its message (`page=-3` is still `searchPage`'s refusal).
 */
export function intQueryParam(value: QueryValue, name: string): number | undefined {
  const first = strQuery(value);
  if (first === undefined) return undefined;
  const text = first.trim();
  if (text === "") return undefined;
  if (!/^-?\d+$/.test(text)) {
    throw new BadUserInputError(`${name} must be an integer`, name);
  }
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed)) {
    throw new BadUserInputError(`${name} must be an integer`, name);
  }
  return parsed;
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
