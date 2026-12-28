import { useRef } from "react";
import { graphQLErrorCodes } from "./graphql-error-codes";
import { createRetrySafeWrite } from "./retry-safe-write";

/**
 * Retry-safe deletes and edits of one entry (w23-routine/549). An entry is
 * named by a hash that counts the identical entries before it. Once a delete
 * whose answer was lost has landed, the same hash names the twin that is left,
 * and a second tap on Delete took that one too. With a `requestId` the server
 * finds what the first tap did and answers with that.
 */

/**
 * Whether a delete or an edit that failed may have been made, or may still be.
 * Only two answers settle it: the entry changed, or it is gone. The server
 * looks for the earlier attempt before it gives either. Any other failure can
 * come before that, a rate limit for one.
 */
export function isEntrySourceUnsettled(error: unknown): boolean {
  const codes = graphQLErrorCodes(error);
  return !codes.includes("CONFLICT") && !codes.includes("NOT_FOUND");
}

type EntrySourceVariables = { ledgerId: string; input: object };

/** Sends deletes and edits, each as a {@link createRetrySafeWrite}. */
export function createEntrySourceWrite(
  wait?: Parameters<typeof createRetrySafeWrite>[1],
) {
  const write = createRetrySafeWrite(isEntrySourceUnsettled, wait);
  return <V extends EntrySourceVariables, T>(
    variables: V,
    send: (variables: V) => Promise<T>,
  ): Promise<T> =>
    write(variables, (requestId) =>
      send(
        requestId === undefined
          ? variables
          : { ...variables, input: { ...variables.input, requestId } },
      ),
    );
}

/** {@link createEntrySourceWrite} for as long as the screen is mounted. */
export function useEntrySourceWrite() {
  return useRef(createEntrySourceWrite()).current;
}
