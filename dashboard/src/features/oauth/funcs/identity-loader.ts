import { assertUserIsKnown } from "@/common/lib/auth/auth";
import type { RouteLoader } from "@/common/types/route-loader";

export type IdentityOAuthConsentLoaderData = {
  initialStep: "login" | "approve";
};

export const identityOauthConsentLoader: RouteLoader<
  "/oauth/identity-consent",
  IdentityOAuthConsentLoaderData
> = async ({ context }) => {
  assertUserIsKnown(context);
  return { initialStep: context.userProfile ? "approve" : "login" };
};
