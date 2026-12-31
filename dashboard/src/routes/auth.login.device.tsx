import { createFileRoute, redirect } from "@tanstack/react-router";
import { assertUserIsKnown, getSignInSearch } from "@/common/lib/auth/auth";
import ErrorPage from "@/common/root-route/error-page";
import DeviceAuthPage from "@/features/auth/pages/device-auth-page";

export const Route = createFileRoute("/auth/login/device")({
  component: DeviceAuthPage,
  errorComponent: ErrorPage,
  staticData: { pageOwnsTitle: true },
  // The reader enters the CLI request code from their own terminal.
  // Keep the code out of the route's search params.
  beforeLoad: ({ context, location }) => {
    assertUserIsKnown(context);
    if (!context.userProfile) {
      throw redirect({
        to: "/auth/login",
        search: getSignInSearch(location, "/auth/login/device"),
      });
    }
  },
});
