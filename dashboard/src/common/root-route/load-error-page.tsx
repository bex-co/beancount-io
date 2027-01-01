import { useState } from "react";
import { useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import ErrorPage from "@/common/root-route/error-page";
import { isChunkLoadError } from "@/common/lib/errors/chunk-load-error";

/**
 * What a route without an error page of its own shows when it cannot be
 * loaded. Without it the server answers with the router's page, which is in
 * English and has no title (w31-routine/739).
 *
 * Any other failure goes on to the boundary around the page: one while the
 * page is drawn, which is reported with its component, and code that a deploy
 * has replaced, which only a reload brings.
 */
export default function LoadErrorPage(props: ErrorComponentProps) {
  const { error } = props;
  const router = useRouter();
  // Asked once: a new attempt takes the error from the router.
  const [couldNotLoad] = useState(() =>
    router.state.matches.some((match) => match.error === error),
  );
  if (!couldNotLoad || isChunkLoadError(error)) throw error;
  return <ErrorPage {...props} />;
}
