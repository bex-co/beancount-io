import { createFileRoute } from "@tanstack/react-router";
import AuthPage from "@/features/auth/pages/auth-callback-page";
import * as z from "zod/mini";
import { assertUserIsKnown } from "@/common/lib/auth/auth";
import { getSEOMetadata, createHeadMeta } from "@/common/lib/seo/seo-helpers";
import { searchString } from "@/common/lib/search-params/tolerant";
import { noReferrerHeaders } from "@/common/lib/http/referrer-headers";

const authSearchSchema = z.object({
  oneTimeToken: searchString(),
  next: searchString(),
});

/**
 * The only link here comes from the API's `GET /ledger/editor/`, which older
 * mobile builds open in a web view. Provider sign-in does not use this page.
 */
export const Route = createFileRoute("/auth/callback")({
  component: AuthPage,
  // Until the server can say who is signed in, the link stays unused, and its
  // reader is not sent to sign in.
  beforeLoad: ({ context }) => assertUserIsKnown(context),
  headers: noReferrerHeaders,
  validateSearch: authSearchSchema,
  head: ({ match }) =>
    createHeadMeta(
      match.context.localization.i18n,
      getSEOMetadata(
        match.context.localization.i18n,
        "seo.authCallback.title",
        "seo.authCallback.description",
      ),
      { noIndex: true, socialPreview: true },
    ),
  ssr: false,
});
