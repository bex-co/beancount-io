import { createFileRoute } from "@tanstack/react-router";
import ApiKeysSettingsPage from "@/features/user-settings/pages/api-keys";

export const Route = createFileRoute("/settings/api-keys")({
  component: ApiKeysSettingsPage,
  staticData: { pageOwnsTitle: true },
});
