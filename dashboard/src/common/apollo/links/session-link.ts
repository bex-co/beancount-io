import { ApolloLink, type ApolloClient } from "@apollo/client";
import { tap } from "rxjs";
import { handleSignedOutSession } from "@/common/apollo/links/auth-error-link";
import {
  askForUser,
  canAskForUserAgain,
  noteSessionOver,
  noteUserAnswer,
  noteUserFailure,
  sayNobodyIsSignedIn,
  startRequest,
  startUserRequest,
} from "@/common/apollo/signed-in-user";
import {
  GetCurrentUserDocument,
  type GetCurrentUserQuery,
} from "@/graphql/definitions";

const signInFields = new Map([
  ["SignIn", "signIn"],
  ["SignInWithEmailCode", "signInWithEmailCode"],
  ["SignInWithOneTimeToken", "signInWithOneTimeToken"],
  ["SignUp", "signUp"],
  ["VerifySignUpOtp", "verifySignUpOtp"],
]);

/** These end the session when they answer `true` or `{ success: true }`. */
const signOutFields = new Map([
  ["Logout", "logout"],
  ["DeleteAccount", "deleteAccount"],
]);

/** Asks who is signed in, and leaves the page if its session has ended. */
export async function checkSession(client: ApolloClient) {
  if (await askForUser(client)) handleSignedOutSession();
}

/**
 * Keep a cache-first profile in sync when a mutation changes the session, and
 * through a read of it that fails (`signed-in-user.ts`).
 */
export function createSessionLink(
  onSignOut: () => void,
  onSignIn?: () => void,
) {
  return new ApolloLink((operation, forward) => {
    const { client } = operation;
    const name = operation.operationName ?? "";
    if (name === "GetCurrentUser") {
      const turn = startUserRequest(client);
      return forward(operation).pipe(
        tap({
          next: ({ data, errors }) => {
            if (sayNobodyIsSignedIn(errors)) noteSessionOver(client);
            else if (!data || errors?.length) noteUserFailure(client, turn);
            else {
              const { userProfile } = data as GetCurrentUserQuery;
              noteUserAnswer(client, turn, userProfile);
            }
          },
          error: () => noteUserFailure(client, turn),
        }),
      );
    }

    const turn = startRequest(client);
    const signInField = signInFields.get(name);
    const signOutField = signOutFields.get(name);
    return forward(operation).pipe(
      tap(({ data, errors }) => {
        if (!signInField && !signOutField) {
          if (data && canAskForUserAgain(client, turn)) {
            void checkSession(client);
          }
          return;
        }
        if (!data || errors?.length) return;
        if (signInField && data[signInField]?.token) {
          // Password, one-time token and registration flows can continue in
          // this document. The next read must use their new session cookie.
          noteSessionOver(client);
          client.cache.evict({ fieldName: "userProfile" });
          onSignIn?.();
        }
        const signOut = signOutField && data[signOutField];
        if (signOut === true || signOut?.success === true) {
          noteSessionOver(client);
          noteUserAnswer(client, startRequest(client), null);
          client.writeQuery({
            query: GetCurrentUserDocument,
            data: { userProfile: null },
          });
          onSignOut();
        }
      }),
    );
  });
}
