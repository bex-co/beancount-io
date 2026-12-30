import { createFileRoute } from "@tanstack/react-router";
import { denyFramingHeaders } from "@/common/lib/http/frame-headers";
import LogoutPage from "@/features/auth/pages/logout-page";

export const Route = createFileRoute("/auth/logout")({
  component: LogoutPage,
  staticData: { pageOwnsTitle: true },
  headers: denyFramingHeaders,
});
