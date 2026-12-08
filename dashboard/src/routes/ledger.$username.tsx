import { createFileRoute, trimPathRight } from "@tanstack/react-router";
import UserProfilePage from "@/features/user-profile/pages/user-profile-page";
import { getSEOMetadata, createHeadMeta } from "@/common/lib/seo/seo-helpers";
import { createHreflangLinks } from "@/common/lib/seo/hreflang";
import { getSelfCanonicalUrl } from "@/common/lib/seo/indexability";
import { userProfileSearchSchema } from "@/features/user-profile/lib/search";
import { userProfileLoader } from "@/features/user-profile/loader";
import { UserProfileNotFoundPage } from "@/features/user-profile/pages/user-profile-not-found-page";
import ErrorPage from "@/common/root-route/error-page";

export const Route = createFileRoute("/ledger/$username")({
  component: UserProfilePage,
  loader: userProfileLoader,
  errorComponent: ErrorPage,
  notFoundComponent: UserProfileNotFoundPage,
  validateSearch: (search) => userProfileSearchSchema.parse(search),
  head: ({ params, match, loaderData }) => {
    if (
      !loaderData?.profileExists ||
      match.status === "error" ||
      match.status === "notFound"
    ) {
      return { meta: [], links: [] };
    }

    const { i18n } = match.context.localization;
    const metadata = getSEOMetadata(
      i18n,
      "seo.userProfile.title",
      "seo.userProfile.description",
      { username: params.username },
    );
    const pathname = trimPathRight(match.pathname);
    return {
      ...createHeadMeta(i18n, metadata, { socialPreview: true }),
      links: [
        {
          rel: "canonical",
          href: getSelfCanonicalUrl({
            pathname,
            search: match.search as Record<string, unknown>,
          }),
        },
        ...createHreflangLinks(pathname),
      ],
    };
  },
});
