import { ApolloLink, type ApolloCache } from "@apollo/client";
import { isAccessLost } from "../ledger-access";

/**
 * Forgets a ledger's cached permissions as soon as the server refuses the read
 * they come from: the ledger is gone, or no longer this user's. The cache keeps
 * its last data through an error, so the next form to open would find "can
 * write" from before the refusal, and stay up until its own read was refused
 * too (w23-routine/532). Whoever still showed them reads them again.
 *
 * Only the permissions go. The figures on screen came from other reads, which
 * get their own answers.
 */
export const refusedAccessLink = (cache: ApolloCache<unknown>): ApolloLink =>
  new ApolloLink((operation, forward) =>
    forward(operation).map((result) => {
      if (
        operation.operationName === "GetLedger" &&
        isAccessLost({ graphQLErrors: result.errors })
      ) {
        cache.evict({
          id: cache.identify({
            __typename: "Ledger",
            id: operation.variables.ledgerId,
          }),
          fieldName: "permissions",
        });
      }
      return result;
    }),
  );
