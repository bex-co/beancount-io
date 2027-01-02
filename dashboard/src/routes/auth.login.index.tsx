import { createFileRoute } from "@tanstack/react-router";
import LoginPage from "@/features/auth/pages/login-page";
import * as z from "zod/mini";
import { searchEnum, searchString } from "@/common/lib/search-params/tolerant";
import { globalPreferencesSearchSchema } from "@/common/lib/search-params/global-preferences";
import { loginBeforeLoad } from "@/features/auth/pages/login-page/loader";
import { oidcErrorSearch } from "@/features/auth/lib/oidc-error";
import { noReferrerHeaders } from "@/common/lib/http/referrer-headers";

const loginSearchSchema = z.object({
  next: searchString(),
  lang: globalPreferencesSearchSchema.shape.lang,
  reason: searchEnum(["expired"]),
  oidcError: oidcErrorSearch(),
  recovery: z.optional(
    z.pipe(
      z.unknown(),
      z.transform((value) =>
        typeof value === "string" && /^rcv_[a-f0-9]{64}$/.test(value)
          ? value
          : undefined,
      ),
    ),
  ),
});

export const Route = createFileRoute("/auth/login/")({
  component: LoginPage,
  staticData: { pageOwnsTitle: true },
  beforeLoad: loginBeforeLoad,
  validateSearch: (search) => loginSearchSchema.parse(search),
  headers: ({ match }) => (match?.search.recovery ? noReferrerHeaders() : {}),
  // Covers arriving by client navigation, which reads no headers.
  head: ({ match }) => ({
    meta: match.search.recovery
      ? [{ name: "referrer", content: "no-referrer" }]
      : [],
  }),
  // ssr: false,
});
