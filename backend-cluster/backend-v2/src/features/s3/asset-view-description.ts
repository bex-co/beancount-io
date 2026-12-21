import { PREVIEW_EXTENSIONS } from "@/features/s3/asset-view-response";

const extensions = new Intl.ListFormat("en", { type: "disjunction" }).format(
  PREVIEW_EXTENSIONS,
);

/**
 * The preview note every download-URL binding publishes: the ledger asset URL
 * (REST `GET /api-gateway/v1/asset-download-url`, GraphQL
 * `getLedgerAssetDownloadUrl`, the MCP `ledgerAssetDownloadUrl` resource) and
 * the temporary asset URL (REST `GET /api-gateway/v1/temp-assets/download-url`,
 * GraphQL `generateTempAssetDownloadUrl`, the MCP `tempAssetDownloadUrl`
 * resource). Surface-neutral by construction: no spelling names its home.
 *
 * Built from the list `viewResponseOverrides` signs by, so the note and the
 * signed response cannot name different files.
 */
export const ASSET_VIEW_DESCRIPTION = `The URL previews a file ending in ${extensions} (any case) inline and downloads any other file as an attachment; a file without an extension previews when its stored content type is one of those formats.`;
