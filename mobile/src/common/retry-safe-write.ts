import { sendEntryWrite } from "./entry-write";
import { isUnsupportedDocumentError } from "./graphql-unsupported";
import { newRequestId } from "./request-id";

/**
 * Sends writes, each under an id kept until it is settled: the same content
 * sent again is the same write, and any other content is a new one. A server
 * older than `requestId` refuses the request before it runs anything; `send`
 * then gets no id, and sends the write as it was sent before.
 */
export function createRetrySafeWrite(
  /** Whether a write that failed may have been made, or may still be. */
  isUnsettled: (error: unknown) => boolean,
  wait?: Parameters<typeof sendEntryWrite>[1],
) {
  const unsettled = new Map<string, string>();
  return async <T>(
    content: object,
    send: (requestId?: string) => Promise<T>,
  ): Promise<T> => {
    const key = JSON.stringify(content);
    const requestId = unsettled.get(key) ?? newRequestId("w");
    unsettled.set(key, requestId);
    try {
      const result = await sendEntryWrite(async () => {
        try {
          return await send(requestId);
        } catch (error) {
          if (!isUnsupportedDocumentError(error)) throw error;
          return send();
        }
      }, wait);
      unsettled.delete(key);
      return result;
    } catch (error) {
      if (!isUnsettled(error)) unsettled.delete(key);
      throw error;
    }
  };
}
