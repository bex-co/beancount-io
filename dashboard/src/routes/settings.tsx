import { createFileRoute } from "@tanstack/react-router";
import { SettingsLayout } from "@/features/user-settings/pages/layout";
import { requireAuth } from "@/common/lib/auth/auth";
import ErrorPage from "@/common/root-route/error-page";
import { denyFramingHeaders } from "@/common/lib/http/frame-headers";

export const Route = createFileRoute("/settings")({
  beforeLoad: requireAuth("/settings"),
  component: SettingsLayout,
  // Also while the server cannot say who is signed in. Without it the server
  // answers with the router's own error page, untranslated and without a title.
  errorComponent: ErrorPage,
  staticData: { pageOwnsTitle: true },
  // Covers every account settings page below it.
  headers: denyFramingHeaders,
});
