import { useRef } from "react";
import { sendEntryWrite } from "./entry-write";
import { graphQLErrorCodes } from "./graphql-error-codes";
import { isUnsupportedDocumentError } from "./graphql-unsupported";
import { newRequestId } from "./request-id";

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
 * Sends deletes and edits, each under an id kept until it is settled: the same
 * content sent again is the same write, and any other content is a new one. A
 * server older than `requestId` refuses the unknown field before it runs
 * anything, and gets the write as it was sent before.
 */
export function createEntrySourceWrite(
  wait?: Parameters<typeof sendEntryWrite>[1],
) {
  const unsettled = new Map<string, string>();
  return async <V extends EntrySourceVariables, T>(
    variables: V,
    send: (variables: V) => Promise<T>,
  ): Promise<T> => {
    const content = JSON.stringify(variables);
    const requestId = unsettled.get(content) ?? newRequestId("w");
    unsettled.set(content, requestId);
    const input = { ...variables.input, requestId };
    try {
      const result = await sendEntryWrite(async () => {
        try {
          return await send({ ...variables, input });
        } catch (error) {
          if (!isUnsupportedDocumentError(error)) throw error;
          return send(variables);
        }
      }, wait);
      unsettled.delete(content);
      return result;
    } catch (error) {
      if (!isEntrySourceUnsettled(error)) unsettled.delete(content);
      throw error;
    }
  };
}

/** {@link createEntrySourceWrite} for as long as the screen is mounted. */
export function useEntrySourceWrite() {
  return useRef(createEntrySourceWrite()).current;
}
