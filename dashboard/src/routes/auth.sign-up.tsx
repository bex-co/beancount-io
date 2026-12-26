import { createFileRoute } from "@tanstack/react-router";
import RegisterFlow from "@/features/auth/pages/register";
import * as z from "zod/mini";
import {
  searchBoolean,
  searchString,
} from "@/common/lib/search-params/tolerant";
import { registerBeforeLoad } from "@/features/auth/pages/register/loader";
import { denyFramingHeaders } from "@/common/lib/http/frame-headers";

const signUpSearchSchema = z.object({
  withDefaultLedger: searchBoolean(),
  src: searchString(),
  by: searchString(),
  // Post-signup destination (e.g. the marketing /pricing page's paid-plan
  // CTAs pass ?next=%2Fpricing). Validated by getSafeRedirectPath before use.
  next: searchString(),
});

export const Route = createFileRoute("/auth/sign-up")({
  component: RegisterFlow,
  staticData: { pageOwnsTitle: true },
  headers: denyFramingHeaders,
  beforeLoad: registerBeforeLoad,
  validateSearch: (search) => signUpSearchSchema.parse(search),
});
