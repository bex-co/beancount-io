import { createFileRoute, redirect } from "@tanstack/react-router";
import { assertUserIsKnown } from "@/common/lib/auth/auth";
import { isRequestWithoutSession } from "@/common/lib/auth/request-without-session";
import ErrorPage from "@/common/root-route/error-page";
import { getSEOMetadata, createHeadMeta } from "@/common/lib/seo/seo-helpers";

export const Route = createFileRoute("/")({
  // The only page here, with a title of its own.
  errorComponent: ErrorPage,
  staticData: { pageOwnsTitle: true },
  beforeLoad: ({ context }) => {
    // The health checks in deploy/ and bex.yaml ask for this page, with no
    // cookie. An API that is down must not make the dashboard fail them, so a
    // request that is surely nobody's goes to sign-in, as ever.
    if (!isRequestWithoutSession()) assertUserIsKnown(context);
    throw redirect({
      to: context.userProfile ? "/auth/welcome" : "/auth/login",
    });
  },
  head: ({ match }) =>
    match.status === "error"
      ? {}
      : createHeadMeta(
          match.context.localization.i18n,
          getSEOMetadata(
            match.context.localization.i18n,
            "seo.home.title",
            "seo.home.description",
          ),
        ),
});
