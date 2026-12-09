import { createFileRoute } from "@tanstack/react-router";
import SSHKeySettingsPage from "@/features/user-settings/pages/ssh-keys";

export const Route = createFileRoute("/settings/ssh-keys")({
  component: SSHKeySettingsPage,
  staticData: { pageOwnsTitle: true },
});
