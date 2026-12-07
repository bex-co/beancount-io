/** A commit to a ledger or a new ledger, said in the reader's language. */
export interface LedgerActivity {
  kind: "committed" | "created";
  ledger: string;
}

/**
 * The server writes ledger activity in English: the Activity feed's `title`
 * and a profile activity's `content` read "Committed to fedex" on a German
 * page (w5/1223). These are its lines for a commit and for a new ledger.
 */
const SERVER_TITLES: ReadonlyArray<[RegExp, LedgerActivity["kind"]]> = [
  [/^Committed to (.+)$/, "committed"],
  [/^Created repository (.+)$/, "created"],
];

/** What an Activity feed title says happened, or null for any other title. */
export function ledgerActivityFromTitle(title: string): LedgerActivity | null {
  for (const [pattern, kind] of SERVER_TITLES) {
    const match = pattern.exec(title.trim());
    if (match?.[1]) return { kind, ledger: match[1] };
  }
  return null;
}

/** What a profile activity's Gitea operation did, or null for any other. */
export function ledgerActivityFromType(
  type: string,
  repoName: string | null | undefined,
): LedgerActivity | null {
  if (!repoName) return null;
  if (type === "commit_repo") return { kind: "committed", ledger: repoName };
  if (type === "create_repo") return { kind: "created", ledger: repoName };
  return null;
}
