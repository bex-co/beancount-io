import { BadUserInputError } from "@/shared/errors";

/** The commit a write names as its `base`: a full sha, so no branch moves it. */
export function readBase(base: unknown): string | undefined {
  if (base === undefined || base === null) return undefined;
  if (typeof base === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(base))
    return base;
  throw new BadUserInputError("base must be a full commit sha", "base");
}
