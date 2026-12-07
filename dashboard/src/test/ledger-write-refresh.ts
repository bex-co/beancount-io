import { gql, type ApolloClient } from "@apollo/client";
import { cacheClears } from "@/common/hooks/use-apollo-cache";
import { GetLedgerEntriesCountPerTypeDocument } from "@/graphql/definitions";

/**
 * What earlier pages left in the cache before a ledger write: the signed-in
 * account, which no write changes, and Statistics' entry counts, which a
 * write does. Returns the cache-clear count to compare with afterwards.
 */
export function seedReadsBeforeWrite(
  client: ApolloClient,
  ledgerId: string,
): number {
  client.cache.writeQuery({
    query: gql`
      query SignedInAccount {
        userProfile {
          id
        }
      }
    `,
    data: { userProfile: { __typename: "UserProfileResponse", id: "qa" } },
  });
  client.cache.writeQuery({
    query: GetLedgerEntriesCountPerTypeDocument,
    variables: { ledgerId },
    data: {
      getLedgerEntriesCountPerType: [
        { __typename: "EntriesByType", type: "Custom", number: 1 },
      ],
    },
  });
  return cacheClears();
}

/**
 * How the cache stands after the write: a ledger write refreshes with
 * `useLedgerWriteRefresh`, so the entry counts are gone (their page refetches
 * them), the account stays, and Out of date counted one more clear and takes
 * the commit as the reader's own (w5/1230).
 */
export function refreshAfterSeed(client: ApolloClient, clearsBefore: number) {
  const { ROOT_QUERY } = client.cache.extract() as { ROOT_QUERY?: object };
  const fields = Object.keys(ROOT_QUERY ?? {}).map((key) =>
    key.replace(/\(.*/, ""),
  );
  return {
    account: fields.includes("userProfile"),
    entryCounts: fields.includes("getLedgerEntriesCountPerType"),
    clears: cacheClears() - clearsBefore,
  };
}

/** The state {@link refreshAfterSeed} reports after a ledger write. */
export const REFRESHED = { account: true, entryCounts: false, clears: 1 };

/** The state {@link refreshAfterSeed} reports when nothing was written. */
export const UNTOUCHED = { account: true, entryCounts: true, clears: 0 };
