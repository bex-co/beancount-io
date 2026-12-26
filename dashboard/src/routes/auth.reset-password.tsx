import { createFileRoute } from "@tanstack/react-router";
import ResetPasswordPage from "@/features/auth/pages/reset-password-page";
import { denyFramingHeaders } from "@/common/lib/http/frame-headers";

export const Route = createFileRoute("/auth/reset-password")({
  component: ResetPasswordPage,
  staticData: { pageOwnsTitle: true },
  headers: denyFramingHeaders,
});
