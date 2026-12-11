import type { FavaApiClient } from "./types";

/** Bytes per KB; the plans state `maxRepoSizeKb` in KB (1 MB = 1024 KB). */
export const KB = 1024;

/** "100 MB", "1 GB", "99.8 MB": the units the plans state the size limit in. */
export function formatLedgerBytes(bytes: number): string {
  const [unit, per] = bytes >= KB ** 3 ? ["GB", KB ** 3] : ["MB", KB ** 2];
  return `${(bytes / per).toLocaleString("en-US", { maximumFractionDigits: 1 })} ${unit}`;
}

/** A ledger's size as its plan's size limit measures it. */
export interface LedgerSizeReading {
  /** Uncompressed bytes of every file in the tree: ledger files and documents. */
  bytes: number;
  /** The commit measured; null when the ledger has no commits. */
  sha: string | null;
}

/**
 * `GET /ledgers/{owner}/{repo}/size` on the ledger service (w7/m10): the
 * measure its write routes hold to the owner's `maxRepoSizeKb`.
 *
 * Hand-written for the reason `fetchDirectiveCount` is: the generated client
 * comes from the retired Python service's spec, which has no such endpoint.
 * It still goes through the client's `request`, so the deadline and the error
 * translation are the shared ones. `ref` measures that commit instead of HEAD.
 */
export async function fetchLedgerSize(
  client: FavaApiClient,
  owner: string,
  repo: string,
  ref?: string,
): Promise<LedgerSizeReading> {
  const response = await client.request<
    { success: true; data: { bytes: number; sha: string | null } },
    unknown
  >({
    path: `/ledgers/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/size`,
    method: "GET",
    format: "json",
    ...(ref ? { query: { ref } } : {}),
  });
  const data = response.data?.data;
  if (typeof data?.bytes !== "number") {
    throw new Error("ledger size returned no bytes");
  }
  return { bytes: data.bytes, sha: data.sha ?? null };
}
