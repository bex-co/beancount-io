import { createFileRoute } from "@tanstack/react-router";
import DangerZoneSettingsPage from "@/features/user-settings/pages/danger-zone";

export const Route = createFileRoute("/settings/danger-zone")({
  component: DangerZoneSettingsPage,
  staticData: { pageOwnsTitle: true },
});
