import { createFileRoute, redirect } from "@tanstack/react-router";
import { getSignInSearch } from "@/common/lib/auth/auth";
import DeviceAuthPage from "@/features/auth/pages/device-auth-page";

export const Route = createFileRoute("/auth/login/device")({
  component: DeviceAuthPage,
  staticData: { pageOwnsTitle: true },
  // The reader enters the CLI request code from their own terminal.
  // Keep the code out of the route's search params.
  beforeLoad: ({ context, location }) => {
    if (!context.userProfile) {
      throw redirect({
        to: "/auth/login",
        search: getSignInSearch(location, "/auth/login/device"),
      });
    }
  },
});
