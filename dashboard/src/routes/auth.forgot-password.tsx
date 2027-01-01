import { createFileRoute } from "@tanstack/react-router";
import ForgotPasswordPage from "@/features/auth/pages/forgot-password-page";
import * as z from "zod/mini";
import { searchString } from "@/common/lib/search-params/tolerant";
import { denyFramingHeaders } from "@/common/lib/http/frame-headers";

const forgotPasswordSearchSchema = z.object({
  // Post-login destination carried through the recovery detour, by the mailed
  // link too. Validated by getSafeRedirectPath before each use.
  next: searchString(),
});

function ForgotPasswordRoute() {
  const { next } = Route.useSearch();
  return <ForgotPasswordPage returnTo={next} />;
}

export const Route = createFileRoute("/auth/forgot-password")({
  component: ForgotPasswordRoute,
  staticData: { pageOwnsTitle: true },
  headers: denyFramingHeaders,
  validateSearch: (search) => forgotPasswordSearchSchema.parse(search),
});
