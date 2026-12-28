import { useState } from "react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { newRequestId, sendEntryWrite } from "./entry-write";
import { EntryWriteMaybeSavedError } from "./entry-write-maybe-saved-error";

/**
 * Retry-safe deletes and edits of one entry (w23-routine/549). An entry is
 * named by a hash that counts the identical entries before it. Once a delete
 * whose answer was lost has landed, the same hash names the twin that is left,
 * and a second click on Delete took that one too. With a `requestId` the
 * server finds what the first click did and answers with that.
 */

/**
 * Whether a delete or an edit that failed may have been made, or may still be.
 * Only two answers settle it: the entry changed, or it is gone. The server
 * looks for the earlier attempt before it gives either. Any other failure can
 * come before that, a rate limit for one.
 */
export function isEntrySourceUnsettled(error: unknown): boolean {
  return !(
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      ({ extensions }) =>
        extensions?.code === "CONFLICT" || extensions?.code === "NOT_FOUND",
    )
  );
}

/**
 * Sends deletes and edits, each under an id kept until it is settled: the same
 * content sent again is the same write, and any other content is a new one.
 */
export function createEntrySourceWrite(
  wait?: Parameters<typeof sendEntryWrite>[1],
) {
  const unsettled = new Map<string, string>();
  return async <V extends { ledgerId: string; input: object }, T>(
    variables: V,
    send: (variables: V) => Promise<T>,
  ): Promise<T> => {
    const content = JSON.stringify(variables);
    const requestId = unsettled.get(content) ?? newRequestId();
    unsettled.set(content, requestId);
    const input = { ...variables.input, requestId };
    try {
      const result = await sendEntryWrite(
        () => send({ ...variables, input }),
        wait,
      );
      unsettled.delete(content);
      return result;
    } catch (error) {
      // Its words are for an entry that may have been added. Trying again is
      // the right advice here, and the generic error gives it.
      if (error instanceof EntryWriteMaybeSavedError) {
        throw new Error("Still in progress after every retry", {
          cause: error,
        });
      }
      if (!isEntrySourceUnsettled(error)) unsettled.delete(content);
      throw error;
    }
  };
}

/** {@link createEntrySourceWrite} for as long as the component is mounted. */
export function useEntrySourceWrite() {
  return useState(() => createEntrySourceWrite())[0];
}
