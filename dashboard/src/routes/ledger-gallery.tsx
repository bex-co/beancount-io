import { createFileRoute } from "@tanstack/react-router";
import GalleryPage from "@/features/ledger-list/pages/gallery-page";
import { validateGallerySearch } from "@/features/ledger-list/pages/gallery-page/search";
import { requireAuth } from "@/common/lib/auth/auth";
import ErrorPage from "@/common/root-route/error-page";

export const Route = createFileRoute("/ledger-gallery")({
  validateSearch: validateGallerySearch,
  component: GalleryPage,
  errorComponent: ErrorPage,
  staticData: { pageOwnsTitle: true },
  beforeLoad: requireAuth("/ledger-gallery"),
});
