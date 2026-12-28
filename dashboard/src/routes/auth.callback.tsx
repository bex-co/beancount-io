import { createFileRoute } from "@tanstack/react-router";
import AuthPage from "@/features/auth/pages/auth-callback-page";
import * as z from "zod/mini";
import { getSEOMetadata, createHeadMeta } from "@/common/lib/seo/seo-helpers";
import { searchString } from "@/common/lib/search-params/tolerant";
import { noReferrerHeaders } from "@/common/lib/http/referrer-headers";

const authSearchSchema = z.object({
  oneTimeToken: searchString(),
  next: searchString(),
});

export const Route = createFileRoute("/auth/callback")({
  component: AuthPage,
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
