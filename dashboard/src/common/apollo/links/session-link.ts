import { ApolloLink } from "@apollo/client";
import { tap } from "rxjs";
import { GetCurrentUserDocument } from "@/graphql/definitions";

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

/** Keep a cache-first profile in sync when a mutation changes the session. */
export function createSessionLink(onSignOut: () => void) {
  return new ApolloLink((operation, forward) => {
    const name = operation.operationName ?? "";
    const signInField = signInFields.get(name);
    const signOutField = signOutFields.get(name);
    if (!signInField && !signOutField) return forward(operation);

    return forward(operation).pipe(
      tap(({ data, errors }) => {
        if (!data || errors?.length) return;
        if (signInField && data[signInField]?.token) {
          // Password, one-time token and registration flows can continue in
          // this document. The next read must use their new session cookie.
          operation.client.cache.evict({ fieldName: "userProfile" });
        }
        const signOut = signOutField && data[signOutField];
        if (signOut === true || signOut?.success === true) {
          operation.client.writeQuery({
            query: GetCurrentUserDocument,
            data: { userProfile: null },
          });
          onSignOut();
        }
      }),
    );
  });
}
