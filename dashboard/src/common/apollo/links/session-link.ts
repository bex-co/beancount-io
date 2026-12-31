import { ApolloLink, Observable, type ApolloClient } from "@apollo/client";
import { mergeMap, NEVER, of, tap } from "rxjs";
import { handleSignedOutSession } from "@/common/apollo/links/auth-error-link";
import { repeatRefusedReads } from "@/common/apollo/refused-reads";
import {
  askForUser,
  canAskForUserAgain,
  isAnotherUser,
  isOutdated,
  isPageLeft,
  leavePage,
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

/**
 * Asks who is signed in. Leaves the page if its session has ended, and brings
 * it up to date if its user is back.
 */
export async function checkSession(client: ApolloClient) {
  const found = await askForUser(client);
  if (found === "ended") handleSignedOutSession();
  if (found === "back") repeatRefusedReads(client);
}

/**
 * Once the page makes way for another user's, it sends nothing more, and no
 * answer to what it had sent arrives.
 */
const untilPageIsLeft = new ApolloLink((operation, forward) => {
  const { client } = operation;
  if (isPageLeft(client)) return NEVER;
  return new Observable((observer) =>
    forward(operation).subscribe({
      next: (result) => isPageLeft(client) || observer.next(result),
      error: (error) => isPageLeft(client) || observer.error(error),
      complete: () => isPageLeft(client) || observer.complete(),
    }),
  );
});

/**
 * Notes who is signed in. Another user's name never reaches this page: once
 * the page is left, `untilPageIsLeft` holds that very answer back too.
 */
function askWhoIsSignedIn(
  operation: ApolloLink.Operation,
  forward: ApolloLink.ForwardFunction,
): Observable<ApolloLink.Result> {
  const { client } = operation;
  const turn = startUserRequest(client);
  return forward(operation).pipe(
    tap({ error: () => noteUserFailure(client, turn) }),
    mergeMap((result) => {
      if (isPageLeft(client)) return NEVER;
      const { data, errors } = result;
      if (sayNobodyIsSignedIn(errors)) noteSessionOver(client);
      else if (!data || errors?.length) noteUserFailure(client, turn);
      else {
        const { userProfile } = data as GetCurrentUserQuery;
        if (isAnotherUser(client, userProfile)) {
          // Since then the user of this page may have signed in again.
          if (isOutdated(client, turn)) {
            return askWhoIsSignedIn(operation, forward);
          }
          leavePage(client);
        } else noteUserAnswer(client, turn, userProfile);
      }
      return of(result);
    }),
  );
}

/**
 * Keep a cache-first profile in sync when a mutation changes the session, and
 * through a read of it that fails, and leave the page once somebody else is
 * signed in (`signed-in-user.ts`).
 */
export function createSessionLink(
  onSignOut: () => void,
  onSignIn?: () => void,
) {
  const sessionLink = new ApolloLink((operation, forward) => {
    const { client } = operation;
    const name = operation.operationName ?? "";
    if (name === "GetCurrentUser") return askWhoIsSignedIn(operation, forward);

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
  return untilPageIsLeft.concat(sessionLink);
}
