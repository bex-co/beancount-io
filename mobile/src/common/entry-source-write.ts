import { useRef } from "react";
import { graphQLErrorCodes } from "./graphql-error-codes";
import { mayBeMadeAnyway } from "./ledger-refusal";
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

/**
 * Sends deletes and edits, each as a {@link createRetrySafeWrite}.
 *
 * `allowRefused` is the user's word that what the ledger last refused, for the
 * errors it would add, is right all the same. The same delete or edit then goes
 * out with `allowInvalid` until it is made, under one id of its own, so that a
 * lost answer does not ask again. Anything else is checked as ever
 * (w31-routine/808).
 */
export function createEntrySourceWrite(
  wait?: Parameters<typeof createRetrySafeWrite>[1],
) {
  const write = createRetrySafeWrite(isEntrySourceUnsettled, wait);
  let refused: string | null = null;
  let allowed: string | null = null;
  const writeSource = async <V extends EntrySourceVariables, T>(
    variables: V,
    send: (variables: V) => Promise<T>,
  ): Promise<T> => {
    const content = JSON.stringify(variables);
    const sent =
      content === allowed
        ? { ...variables, input: { ...variables.input, allowInvalid: true } }
        : variables;
    try {
      const result = await write(sent, (requestId) =>
        send(
          requestId === undefined
            ? sent
            : { ...sent, input: { ...sent.input, requestId } },
        ),
      );
      allowed = null;
      return result;
    } catch (error) {
      refused = mayBeMadeAnyway(error) ? content : null;
      throw error;
    }
  };
  return Object.assign(writeSource, {
    allowRefused: () => {
      allowed = refused;
    },
  });
}

/** {@link createEntrySourceWrite} for as long as the screen is mounted. */
export function useEntrySourceWrite() {
  return useRef(createEntrySourceWrite()).current;
}
