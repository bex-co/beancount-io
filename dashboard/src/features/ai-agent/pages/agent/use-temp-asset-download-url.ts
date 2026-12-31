import { useApolloClient } from "@apollo/client/react";
import { GenerateTempAssetDownloadUrlDocument } from "@/graphql/definitions";

/**
 * Asks for a presigned link to a file uploaded for the AI agent, as the `url`
 * of a message's file part. Ask right before the message is sent, so the link
 * is as fresh as possible.
 *
 * Every call is a request of its own, so the links of one message's files can
 * be asked for at once. A lazy query would abort each call at the next one.
 */
export function useTempAssetDownloadUrl() {
  const client = useApolloClient();

  const fetchDownloadUrl = async (objectKey: string): Promise<string> => {
    const { data } = await client.query({
      query: GenerateTempAssetDownloadUrlDocument,
      variables: { objectKey },
      fetchPolicy: "no-cache",
    });
    const url = data?.generateTempAssetDownloadUrl?.downloadUrl;
    if (!url) throw new Error("Failed to get download URL for attachment");
    return url;
  };

  return { fetchDownloadUrl };
}
