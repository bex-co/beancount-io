import { ApolloLink } from "@apollo/client";

type Listener = (operationName: string) => void;

const listeners = new Set<Listener>();

/**
 * Tells each listener the name of every operation the server answers, once
 * Apollo has written the answer. An answer with GraphQL errors counts: the
 * server was reached. A request that fails in transit tells no one.
 */
export const serverAnswerLink = new ApolloLink((operation, forward) =>
  forward(operation).map((result) => {
    if (listeners.size > 0) {
      const { operationName } = operation;
      setTimeout(() => {
        for (const listener of [...listeners]) listener(operationName);
      }, 0);
    }
    return result;
  }),
);

/**
 * Reads `refetch` again each time the server answers an operation other than
 * `operationName`, one read at a time, until the returned function is called.
 * For a read that never reached the server and that nothing on screen asks
 * for again: a screen's Try again or pull re-reads its own list, and the
 * server answering it means this read can get through now (w23-routine/361).
 * Its own answer is skipped: it is already on its way to the read.
 */
export function rereadOnServerAnswer(
  operationName: string,
  refetch: () => Promise<unknown>,
): () => void {
  let reading = false;
  const listener: Listener = (answered) => {
    if (answered === operationName || reading) return;
    reading = true;
    refetch()
      .catch(() => undefined)
      .finally(() => {
        reading = false;
      });
  };
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
