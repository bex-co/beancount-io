import { createFileRoute } from "@tanstack/react-router";
import LoginPage from "@/features/auth/pages/login-page";
import { z } from "zod";
import { searchEnum, searchString } from "@/common/lib/search-params/tolerant";
import { globalPreferencesSearchSchema } from "@/common/lib/search-params/global-preferences";
import { loginBeforeLoad } from "@/features/auth/pages/login-page/loader";
import { oidcErrorSearch } from "@/features/auth/lib/oidc-error";

const loginSearchSchema = z.object({
  next: searchString(),
  lang: globalPreferencesSearchSchema.shape.lang,
  reason: searchEnum(["expired"]),
  oidcError: oidcErrorSearch(),
  recovery: z
    .unknown()
    .transform((value) =>
      typeof value === "string" && /^rcv_[a-f0-9]{64}$/.test(value)
        ? value
        : undefined,
    )
    .optional(),
});

export const Route = createFileRoute("/auth/login/")({
  component: LoginPage,
  staticData: { pageOwnsTitle: true },
  beforeLoad: loginBeforeLoad,
  validateSearch: (search) => loginSearchSchema.parse(search),
  head: ({ match }) => ({
    meta: match.search.recovery
      ? [{ name: "referrer", content: "no-referrer" }]
      : [],
  }),
  // ssr: false,
});
