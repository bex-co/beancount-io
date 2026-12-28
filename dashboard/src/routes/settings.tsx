import { createFileRoute } from "@tanstack/react-router";
import { SettingsLayout } from "@/features/user-settings/pages/layout";
import { requireAuth } from "@/common/lib/auth/auth";
import { denyFramingHeaders } from "@/common/lib/http/frame-headers";

export const Route = createFileRoute("/settings")({
  beforeLoad: requireAuth("/settings"),
  component: SettingsLayout,
  // Covers every account settings page below it.
  headers: denyFramingHeaders,
});
