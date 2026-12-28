import { createFileRoute, Outlet } from "@tanstack/react-router";
import { denyFramingHeaders } from "@/common/lib/http/frame-headers";

export const Route = createFileRoute("/auth/login")({
  component: Outlet,
  // Covers the sign-in page and the CLI device approval below it.
  headers: denyFramingHeaders,
});
