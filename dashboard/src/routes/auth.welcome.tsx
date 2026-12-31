import * as z from "zod/mini";
import { createFileRoute } from "@tanstack/react-router";
import ErrorPage from "@/common/root-route/error-page";
import WelcomePage from "@/features/ledger-list/pages/welcome-page";
import { welcomeLoader } from "@/features/ledger-list/pages/welcome-page/loader";
import { searchString } from "@/common/lib/search-params/tolerant";
import { denyFramingHeaders } from "@/common/lib/http/frame-headers";

export const Route = createFileRoute("/auth/welcome")({
  validateSearch: z.object({
    oauthUid: searchString(),
    oauthScope: searchString(),
  }),
  loaderDeps: ({ search }) => search,
  component: WelcomePage,
  errorComponent: ErrorPage,
  staticData: { pageOwnsTitle: true },
  headers: denyFramingHeaders,
  loader: welcomeLoader,
});
