import {
  ApolloClient,
  ApolloLink,
  HttpLink,
  InMemoryCache,
} from "@apollo/client";
import { config } from "@/config/config";
import {
  authErrorLink,
  handleSignedOutSession,
} from "@/common/apollo/links/auth-error-link";
import { newerFieldsLink } from "@/common/apollo/links/newer-fields-link";
import { createSessionLink } from "@/common/apollo/links/session-link";
import { GetCurrentUserDocument } from "@/graphql/definitions";

let clientInstance: ReturnType<typeof createApolloCsrClientImpl> | null = null;

/** Create an Apollo client for client-side rendering. */
function createApolloCsrClientImpl() {
  const sessionChannel =
    typeof window !== "undefined" &&
    typeof window.BroadcastChannel === "function"
      ? new window.BroadcastChannel("beancount-session")
      : undefined;
  const client = new ApolloClient({
    link: ApolloLink.from([
      authErrorLink,
      createSessionLink(() => sessionChannel?.postMessage("signed-out")),
      newerFieldsLink,
      new HttpLink({
        uri: config.apiUrl,
        fetch,
        credentials: "include",
      }),
    ]),
    cache: new InMemoryCache(),
  });
  sessionChannel?.addEventListener("message", ({ data }) => {
    if (
      data === "signed-out" &&
      client.readQuery({ query: GetCurrentUserDocument })?.userProfile
    ) {
      handleSignedOutSession();
    }
  });
  return client;
}

export function createApolloCsrClient() {
  if (!clientInstance) {
    clientInstance = createApolloCsrClientImpl();
  }
  return clientInstance;
}
