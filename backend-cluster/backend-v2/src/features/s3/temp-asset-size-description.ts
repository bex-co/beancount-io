import { config } from "@/config/config";
import { formatTempAssetLimit } from "@/features/s3/temp-asset-size";

/**
 * The size note every upload-URL binding publishes: the REST
 * `POST /api-gateway/v1/temp-assets/upload-url` route, the GraphQL
 * `generateTempAssetUploadUrl` mutation and the MCP tool of that name.
 * Surface-neutral by construction: no spelling names its home.
 *
 * The URL signs no length, so the PUT itself succeeds. What takes the object
 * up refuses one over `tempAssetMaxBytes` first: file and receipt parsing, and
 * a receipt insert, wherever the ledger keeps its receipts.
 */
export const TEMP_ASSET_SIZE_DESCRIPTION = `The API takes at most ${formatTempAssetLimit(config.tempAssetMaxBytes)} per upload: parsing a larger one, or inserting it as a receipt, fails with BAD_USER_INPUT.`;
