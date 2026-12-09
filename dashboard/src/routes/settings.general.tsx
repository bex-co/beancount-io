import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { oidcErrorSearch } from "@/features/auth/lib/oidc-error";
import GeneralSettingsPage from "@/features/user-settings/pages/general";

export const Route = createFileRoute("/settings/general")({
  component: GeneralSettingsPage,
  staticData: { pageOwnsTitle: true },
  validateSearch: (search) =>
    z.object({ oidcError: oidcErrorSearch() }).parse(search),
});
