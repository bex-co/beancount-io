import { useRootContext } from "@/common/hooks/use-root-context";

/**
 * Whether a user is known to be signed in. Also false while the server could
 * not say, so ask `useAuthStatus` before sending a reader to sign in.
 */
export function useIsAuthenticated(): boolean {
  const { userProfile } = useRootContext();
  return userProfile != null;
}
