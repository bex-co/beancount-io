import { createFileRoute } from "@tanstack/react-router";
import ResetPasswordPage from "@/features/auth/pages/reset-password-page";
import { denyFramingHeaders } from "@/common/lib/http/frame-headers";
import { noReferrerHeaders } from "@/common/lib/http/referrer-headers";

export const Route = createFileRoute("/auth/reset-password")({
  component: ResetPasswordPage,
  staticData: { pageOwnsTitle: true },
  headers: () => ({ ...denyFramingHeaders(), ...noReferrerHeaders() }),
});
