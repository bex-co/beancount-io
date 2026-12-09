import { createFileRoute } from "@tanstack/react-router";
import GalleryPage from "@/features/ledger-list/pages/gallery-page";
import { validateGallerySearch } from "@/features/ledger-list/pages/gallery-page/search";
import { requireAuth } from "@/common/lib/auth/auth";

export const Route = createFileRoute("/ledger-gallery")({
  validateSearch: validateGallerySearch,
  component: GalleryPage,
  staticData: { pageOwnsTitle: true },
  beforeLoad: requireAuth("/ledger-gallery"),
});
