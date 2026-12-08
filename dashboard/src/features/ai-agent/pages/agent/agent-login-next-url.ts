import { getSafeRedirectPath } from "@/common/lib/auth/auth";

/** `q` restores the Ask composer after login. The page never submits it automatically. */
export function buildAgentLoginNextUrl(
  currentHref: string,
  question?: string,
): string {
  const safeHref = getSafeRedirectPath(currentHref);
  if (!safeHref) return "/";
  if (question === undefined) return safeHref;

  const next = new URL(safeHref, "https://placeholder.invalid");
  const draft = question.trim();
  if (draft) next.searchParams.set("q", draft);
  else next.searchParams.delete("q");
  return `${next.pathname}${next.search}${next.hash}`;
}
