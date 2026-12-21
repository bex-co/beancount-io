import { config } from "@/config/config";
import { formatTempAssetLimit } from "@/features/s3/temp-asset-size";

/**
 * The size note every upload-URL binding publishes: the REST
 * `POST /api-gateway/v1/temp-assets/upload-url` route, the GraphQL
 * `generateTempAssetUploadUrl` mutation and the MCP tool of that name.
 * Surface-neutral by construction: no spelling names its home.
 *
 * The URL signs no length, so the PUT itself succeeds. The readers refuse an
 * object over `tempAssetMaxBytes` before downloading it: file and receipt
 * parsing, and a receipt insert into a ledger that keeps receipts in git. A
 * receipt kept in object storage is never downloaded, so its insert is not
 * capped, and the note does not claim it is.
 */
export const TEMP_ASSET_SIZE_DESCRIPTION = `The API reads at most ${formatTempAssetLimit(config.tempAssetMaxBytes)} of an upload: parsing a larger one, or inserting it as a receipt kept in the ledger's git, fails with BAD_USER_INPUT.`;
