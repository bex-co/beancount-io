import { createFileRoute } from "@tanstack/react-router";
import ResetPasswordPage from "@/features/auth/pages/reset-password-page";
import { denyFramingHeaders } from "@/common/lib/http/frame-headers";
import { noReferrerHeaders } from "@/common/lib/http/referrer-headers";
import * as z from "zod/mini";
import { searchString } from "@/common/lib/search-params/tolerant";

// Loose, so the mailed token reaches the page as it came.
const resetPasswordSearchSchema = z.looseObject({
  // Post-login destination carried by the mailed link. Validated by
  // getSafeRedirectPath before use.
  next: searchString(),
});

export const Route = createFileRoute("/auth/reset-password")({
  component: ResetPasswordPage,
  staticData: { pageOwnsTitle: true },
  headers: () => ({ ...denyFramingHeaders(), ...noReferrerHeaders() }),
  validateSearch: (search) => resetPasswordSearchSchema.parse(search),
});
