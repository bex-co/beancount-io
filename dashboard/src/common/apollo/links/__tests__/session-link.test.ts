import { ApolloClient, ApolloLink, InMemoryCache } from "@apollo/client";
import { of } from "rxjs";
import { describe, expect, it, vi } from "vitest";
import {
  DeleteAccountDocument,
  GetCurrentUserDocument,
  LogoutDocument,
  SignInDocument,
  SignUpDocument,
} from "@/graphql/definitions";
import { createSessionLink } from "../session-link";

function buildClient(response: ApolloLink.Result) {
  const signedOut = vi.fn();
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: createSessionLink(signedOut).concat(
      new ApolloLink(() => of(response)),
    ),
  });
  client.writeQuery({
    query: GetCurrentUserDocument,
    data: { userProfile: null },
  });
  return { client, signedOut };
}

describe("profile cache across session mutations", () => {
  it("evicts the anonymous profile after a successful same-document sign-in", async () => {
    const { client, signedOut } = buildClient({
      data: {
        signIn: {
          __typename: "TokenAuthResponse",
          token: "fixture",
          expireAt: "2026-12-09T00:00:00Z",
        },
      },
    });
    await client.mutate({
      mutation: SignInDocument,
      variables: { email: "qa@example.test", password: "fixture" },
    });
    expect(client.readQuery({ query: GetCurrentUserDocument })).toBeNull();
    expect(signedOut).not.toHaveBeenCalled();
  });

  it("keeps the cached identity when a sign-up still requires verification", async () => {
    const { client, signedOut } = buildClient({
      data: {
        signUp: {
          __typename: "SignUpResponse",
          sessionId: "fixture",
          expireAt: "2026-12-09T00:00:00Z",
          token: null,
          tokenExpireAt: null,
        },
      },
    });
    await client.mutate({
      mutation: SignUpDocument,
      variables: {
        email: "qa@example.test",
        password: "fixture",
        firstName: "QA",
        lastName: "Fixture",
      },
    });
    expect(client.readQuery({ query: GetCurrentUserDocument })).toEqual({
      userProfile: null,
    });
    expect(signedOut).not.toHaveBeenCalled();
  });

  it.each([
    [
      "logout succeeds",
      LogoutDocument,
      { logout: { __typename: "LogoutResponse", success: true } },
      true,
    ],
    [
      "logout is refused",
      LogoutDocument,
      { logout: { __typename: "LogoutResponse", success: false } },
      false,
    ],
    [
      "the account is deleted",
      DeleteAccountDocument,
      { deleteAccount: true },
      true,
    ],
    [
      "the account is not deleted",
      DeleteAccountDocument,
      { deleteAccount: false },
      false,
    ],
  ])(
    "signs this tab and the others out only when the session ended: %s",
    async (_, mutation, data, success) => {
      const { client, signedOut } = buildClient({ data });
      client.cache.evict({ fieldName: "userProfile" });
      await client.mutate({ mutation });
      expect(signedOut).toHaveBeenCalledTimes(success ? 1 : 0);
      expect(client.readQuery({ query: GetCurrentUserDocument })).toEqual(
        success ? { userProfile: null } : null,
      );
    },
  );
});
