import { ApolloClient, ApolloLink, HttpLink } from "@apollo/client";
import { setContext } from "@apollo/client/link/context";

import { getEndpoint } from "@/common/request";
import { onErrorLink } from "@/common/apollo/error-handling";
import { refusedAccessLink } from "@/common/apollo/refused-access";
import { readLimitLink } from "@/common/apollo/read-limit";
import { serverAnswerLink } from "@/common/apollo/server-answers";
import { unconfirmedWriteLink } from "@/common/apollo/unconfirmed-writes";
import { writeLimitLink } from "@/common/apollo/write-limit";
import { cache } from "@/common/apollo/cache";
import { APOLLO_DEFAULT_OPTIONS } from "@/common/apollo/default-options";
import { oauthTokenManager } from "@/common/oauth/oauth-token-manager";
import { buildAuthHeaders } from "@/common/apollo/auth-headers";
import { sessionOwnerContext } from "@/common/apollo/auth-error-link";
import { sessionVar } from "@/common/vars/session";

const middlewareLink = setContext(async (_request, { headers = {} }) => {
  // Read together with the token, before anything is awaited, so the operation
  // is tied to the session whose token it carries.
  const owner = sessionOwnerContext(sessionVar());
  const token = await oauthTokenManager.getAccessToken();
  return {
    ...owner,
    headers: buildAuthHeaders(headers, token),
  };
});

// use with apollo-client
const link = middlewareLink.concat(
  ApolloLink.from([
    unconfirmedWriteLink,
    serverAnswerLink,
    refusedAccessLink(cache),
    onErrorLink,
    // Next to the request: one sent again with a new token gets the full time,
    // and Apollo's error link does not pass on that one is dropped.
    writeLimitLink,
    readLimitLink,
    new HttpLink({
      // HttpLink accepts a URI resolver. Reading it per operation makes a
      // runtime server change effective without recreating Apollo providers.
      uri: () => getEndpoint("api-gateway/"),
      // The bearer token is the only credential, and it goes to the selected
      // server alone: no stored cookies, no following a redirect elsewhere.
      credentials: "omit",
      fetchOptions: { redirect: "error" },
    }),
  ]),
);

export const apolloClient = new ApolloClient({
  link,
  cache,
  defaultOptions: APOLLO_DEFAULT_OPTIONS,
});
