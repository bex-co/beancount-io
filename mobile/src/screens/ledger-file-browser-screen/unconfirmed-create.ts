import type { ApolloClient } from "@apollo/client";
import { CONNECTION_TIMEOUT_MS } from "../../common/oauth/discovery";
import { settleWithin } from "../../common/settle-within";
import {
  GetCommitDetailsDocument,
  type GetCommitDetailsQuery,
  GetLedgerDirContentDocument,
  type GetLedgerDirContentQuery,
} from "../../generated-graphql/graphql";
import { parentDirectory } from "./utils";

/** A file sent to be created, kept while it is unknown whether it was. */
export type NewFile = {
  ledgerId: string;
  path: string;
  /** As typed, for the messages. */
  filename: string;
  /** Whether the entry point is to include it. */
  include: boolean;
  /** When it was first sent, on `Date.now()`'s clock. */
  sentAt: number;
  /** When it exists if it ever will, or 0 while no answer to it was lost. */
  settledBy: number;
};

/** The commit message a new file is sent with, and known by afterwards. */
export const createMessage = (path: string): string => `create ${path}`;

/** How far the phone's clock may be from the server's. */
const CLOCK_SLACK_MS = 5 * 60_000;

/**
 * What is at the path of a create whose answer was lost, or null when that
 * cannot be read now. `made` is the file this create made: still empty, and
 * last committed by a create of this app while this one was under way. An older
 * or later one is `doubtful` (or the phone's clock is wrong), and a file with
 * anything in it, or made any other way, is `taken`. The same name created empty
 * from another phone in those same minutes cannot be told apart.
 */
export async function lookForCreated(
  client: ApolloClient<object>,
  { ledgerId, path, sentAt, settledBy }: NewFile,
): Promise<"made" | "doubtful" | "taken" | "absent" | null> {
  const look = async () => {
    const { data } = await client.query<GetLedgerDirContentQuery>({
      query: GetLedgerDirContentDocument,
      variables: { ledgerId, dirPath: parentDirectory(path) || undefined },
      fetchPolicy: "network-only",
      // A read already on its way may have left before the file was made.
      context: { queryDeduplication: false },
    });
    const entry = data.getLedgerDirContent.find((item) => item.path === path);
    if (!entry) return "absent";
    if (entry.type !== "file" || entry.size !== 0 || !entry.lastCommitSha) {
      return "taken";
    }
    const commit = await client.query<GetCommitDetailsQuery>({
      query: GetCommitDetailsDocument,
      variables: { ledgerId, sha: entry.lastCommitSha },
    });
    const { message, author } = commit.data.getCommitDetails;
    if (message.trim() !== createMessage(path)) return "taken";
    const madeAt = Date.parse(author.date);
    return madeAt >= sentAt - CLOCK_SLACK_MS &&
      madeAt <= settledBy + CLOCK_SLACK_MS
      ? "made"
      : "doubtful";
  };
  try {
    // Bounded: "Saving…" is up meanwhile, over what may be a dead connection.
    const looked = await settleWithin(look(), CONNECTION_TIMEOUT_MS);
    return looked.status === "done" ? looked.value : null;
  } catch {
    return null;
  }
}
