import { createFileRoute, redirect } from "@tanstack/react-router";
import DeviceAuthPage from "@/features/auth/pages/device-auth-page";

export const Route = createFileRoute("/auth/login/device")({
  component: DeviceAuthPage,
  staticData: { pageOwnsTitle: true },
  // Deliberately no search params: the page identifies a CLI request only by a
  // code the person reads off their own terminal, so a link to this route
  // carries nothing an attacker could get someone to approve.
  beforeLoad: ({ context }) => {
    if (!context.userProfile) {
      throw redirect({
        to: "/auth/login",
        search: { next: "/auth/login/device" },
      });
    }
  },
});
