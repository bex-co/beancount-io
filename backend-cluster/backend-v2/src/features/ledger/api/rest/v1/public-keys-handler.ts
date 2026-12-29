import { z } from "@/shared/zod-openapi-setup";
import { HOST_PAGE_MAX } from "@/shared/host-page";
import { v1Route } from "@/server/rest/v1-route";
import { intQuery, json } from "@/server/rest/v1-schemas";

const publicKeySchema = z.object({
  id: z.number(),
  fingerprint: z.string(),
  key: z.string(),
  lastUsedAt: z.string().optional(),
  title: z.string(),
  createdAt: z.string(),
});
const publicKeyListQuery = z
  .object({
    page: intQuery({ min: 1 }).optional(),
    limit: intQuery({ min: 1, max: HOST_PAGE_MAX }).optional(),
  })
  .strict();
// A key id is a positive integer. A fraction would be truncated downstream and
// name a different key than the caller asked for (w5/023).
const publicKeyIdQuery = z
  .object({ keyId: intQuery({ positive: true }) })
  .strict();
const publicKeyCreateInput = z
  .object({
    key: z.string(),
    title: z.string(),
    readOnly: z.boolean().nullable().default(false).openapi({
      description:
        "Omit it or send false or null; true is refused because read-only SSH keys aren't supported.",
    }),
  })
  .strict();

export const PUBLIC_KEY_ROUTES = [
  v1Route({
    method: "get",
    path: "/api-gateway/v1/public-keys",
    summary: "List the caller's SSH public keys",
    description:
      "Administrative account operation; a credential pinned to one ledger gets 403. Uses the authenticated user. Pagination is passed to the key service.",
    query: publicKeyListQuery,
    pagedRead: "ledgerPublicKeys",
    responses: { 200: json("SSH public keys", z.array(publicKeySchema)) },
    handler: async ({ layers }, { identity, query }) =>
      layers.services.ledgerPublicKey.listPublicKeys(identity, query),
  }),
  v1Route({
    method: "get",
    path: "/api-gateway/v1/public-keys/{keyId}",
    summary: "Read the caller's SSH public key",
    description:
      "Administrative account operation; a credential pinned to one ledger gets 403. The key is fetched using the authenticated user's key API.",
    params: publicKeyIdQuery,
    responses: { 200: json("SSH public key", publicKeySchema) },
    handler: async ({ layers }, { identity, params }) =>
      layers.services.ledgerPublicKey.getPublicKey(identity, params.keyId),
  }),
  v1Route({
    method: "post",
    path: "/api-gateway/v1/public-keys",
    summary: "Create an SSH public key for the caller",
    description:
      "Administrative account operation; a credential pinned to one ledger, or a CLI sign-in, gets 403: add keys from a browser. Key format and uniqueness are checked by the repository service. Every SSH key can push to the ledgers its owner can write: readOnly defaults to false, and readOnly: true is refused with 400 BAD_USER_INPUT. For read-only access, use a ledger.read API key over HTTPS.",
    body: publicKeyCreateInput,
    responses: { 200: json("Created SSH public key", publicKeySchema) },
    handler: async ({ layers }, { identity, body }) =>
      layers.services.ledgerPublicKey.createPublicKey(identity, {
        ...body,
        readOnly: body.readOnly ?? undefined,
      }),
  }),
  v1Route({
    method: "delete",
    path: "/api-gateway/v1/public-keys/{keyId}",
    summary: "Delete the caller's SSH public key",
    description:
      "Administrative account operation; a credential pinned to one ledger gets 403. The repository service enforces key ownership.",
    params: publicKeyIdQuery,
    responses: {
      200: json("Deleted key identifier", z.object({ id: z.number() })),
    },
    handler: async ({ layers }, { identity, params }) =>
      layers.services.ledgerPublicKey.deletePublicKey(identity, params.keyId),
  }),
];
