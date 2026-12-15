import { createFileRoute } from "@tanstack/react-router";
import ForgotPasswordPage from "@/features/auth/pages/forgot-password-page";
import * as z from "zod/mini";
import { searchString } from "@/common/lib/search-params/tolerant";

const forgotPasswordSearchSchema = z.object({
  // Post-login destination carried through a cancelled recovery detour.
  // Validated by getSafeRedirectPath before use on login.
  next: searchString(),
});

export const Route = createFileRoute("/auth/forgot-password")({
  component: ForgotPasswordPage,
  staticData: { pageOwnsTitle: true },
  validateSearch: (search) => forgotPasswordSearchSchema.parse(search),
});
