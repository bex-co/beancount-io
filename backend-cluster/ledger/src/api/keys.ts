import Router from "@koa/router";
import type { PublicKey } from "@/features/gitea/client/gitea-api";
import { isGiteaNotFound } from "@/features/gitea/utils/gitea-error";
import { authMiddleware, giteaClientForRequest } from "@/server/auth";
import { successResponse } from "@/server/envelope";
import { NotFoundDetailError } from "@/server/py-errors";
import { intPathParam, intQuery } from "./query-params";

/** Gitea's answer to a key id it holds no key under. */
const KEY_NOT_FOUND = "The target couldn't be found.";

/** Python `KeyPublic` — required id/fingerprint/key/title/created_at. */
interface KeyPublic {
  id: number;
  fingerprint: string;
  key: string;
  last_used_at: string | null;
  title: string;
  created_at: string;
}

function toKeyPublic(key: PublicKey): KeyPublic {
  const { created_at, last_used_at } = key;
  // Gitea initializes its last-used timestamp to the creation time.
  const hasBeenUsed =
    last_used_at && Date.parse(last_used_at) > Date.parse(created_at ?? "");
  return {
    id: key.id as number,
    fingerprint: key.fingerprint as string,
    key: key.key as string,
    last_used_at: hasBeenUsed ? last_used_at : null,
    title: key.title as string,
    created_at: created_at as string,
  };
}

export function setKeysHandler(router: Router): void {
  // operationId: createPublicKey — POST /keys (201)
  router.post("/keys", authMiddleware, async (ctx) => {
    const body = (ctx.request.body ?? {}) as {
      key: string;
      title: string;
      read_only?: boolean;
    };
    const client = giteaClientForRequest(ctx);
    const res = await client.user.userCurrentPostKey({
      key: body.key,
      title: body.title,
      read_only: body.read_only ?? false,
    });
    ctx.status = 201;
    ctx.body = successResponse(toKeyPublic(res.data as PublicKey));
  });

  // operationId: listPublicKeys — GET /keys
  router.get("/keys", authMiddleware, async (ctx) => {
    const client = giteaClientForRequest(ctx);
    const page = intQuery(ctx.query.page);
    const limit = intQuery(ctx.query.limit);
    const res = await client.user.userCurrentListKeys({ page, limit });
    ctx.body = successResponse(
      ((res.data ?? []) as PublicKey[]).map(toKeyPublic),
    );
  });

  // operationId: getPublicKey — GET /keys/{key_id}
  router.get("/keys/:key_id", authMiddleware, async (ctx) => {
    const client = giteaClientForRequest(ctx);
    const key = await client.user
      .userCurrentGetKey(intPathParam(ctx.params.key_id, "key_id"))
      .then(
        (res) => res.data as PublicKey,
        (err: unknown) => {
          if (isGiteaNotFound(err)) return undefined;
          throw err;
        },
      );
    // Gitea finds the id among every user's keys, and names the owner only to
    // the owner or a site admin, whom Gitea's own answer for the caller tells
    // apart. A key that is not the caller's own is answered exactly as a
    // missing one.
    const owner = key?.user?.login;
    const caller = owner && (await client.user.userGetCurrent()).data.login;
    if (!key || !owner || owner.toLowerCase() !== caller?.toLowerCase()) {
      throw new NotFoundDetailError(KEY_NOT_FOUND);
    }
    ctx.body = successResponse(toKeyPublic(key));
  });

  // operationId: deletePublicKey — DELETE /keys/{key_id}
  router.delete("/keys/:key_id", authMiddleware, async (ctx) => {
    const client = giteaClientForRequest(ctx);
    await client.user.userCurrentDeleteKey(
      intPathParam(ctx.params.key_id, "key_id"),
    );
    ctx.body = successResponse(null);
  });
}
