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
import {
  checkSession,
  createSessionLink,
} from "@/common/apollo/links/session-link";
import {
  noteSessionElsewhere,
  onUserElsewhere,
} from "@/common/apollo/signed-in-user";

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
      createSessionLink(
        () => sessionChannel?.postMessage("signed-out"),
        () => sessionChannel?.postMessage("signed-in"),
      ),
      new HttpLink({
        uri: config.apiUrl,
        fetch,
        credentials: "include",
      }),
    ]),
    cache: new InMemoryCache(),
  });
  const hear = (signedOut: boolean) => {
    // Either way it is no longer sure that this user is signed in, and a read
    // that fails must not keep them on the page.
    if (!noteSessionElsewhere(client, signedOut)) return;
    if (signedOut) handleSignedOutSession();
    else void checkSession(client);
  };
  sessionChannel?.addEventListener("message", ({ data }) => {
    hear(data === "signed-out");
  });
  if (typeof window !== "undefined") {
    onUserElsewhere(client, () => hear(false));
  }
  return client;
}

export function createApolloCsrClient() {
  if (!clientInstance) {
    clientInstance = createApolloCsrClientImpl();
  }
  return clientInstance;
}
