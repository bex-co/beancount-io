import Router from "@koa/router";
import type { User } from "@/features/gitea/client/gitea-api";
import { authMiddleware, giteaClientForRequest } from "@/server/auth";
import { successResponse } from "@/server/envelope";
import { toUserPublic, type UserPublic } from "./serializers";
import { intQuery, usernamePathParam } from "./query-params";
import { isGiteaNotFound } from "@/features/gitea/utils/gitea-error";
import { NotFoundError } from "@/shared/errors/domain-errors";

/** Python `LedgerCollaboratorPermission`. */
interface LedgerCollaboratorPermission {
  permission: string | null;
  role_name: string | null;
  user: UserPublic | null;
}

/** The route's params, with the owner and collaborator held to a username. */
function accountParams(params: Record<string, string>): {
  owner: string;
  repo_name: string;
  collaborator: string;
} {
  return {
    owner: usernamePathParam(params.owner, "owner"),
    repo_name: params.repo_name,
    collaborator: usernamePathParam(params.collaborator, "collaborator"),
  };
}

export function setCollaboratorsHandler(router: Router): void {
  // operationId: listLedgerCollaborators — GET /collaborators/{o}/{r}
  router.get(
    "/collaborators/:owner/:repo_name",
    authMiddleware,
    async (ctx) => {
      const owner = usernamePathParam(ctx.params.owner, "owner");
      const client = giteaClientForRequest(ctx);
      const page = intQuery(ctx.query.page);
      const limit = intQuery(ctx.query.limit);
      const res = await client.repos.repoListCollaborators(
        owner,
        ctx.params.repo_name,
        { page, limit },
      );
      ctx.body = successResponse(
        ((res.data ?? []) as User[]).map(toUserPublic),
      );
    },
  );

  // operationId: getLedgerCollaboratorPermission — GET /collaborators/{o}/{r}/{collaborator}
  router.get(
    "/collaborators/:owner/:repo_name/:collaborator",
    authMiddleware,
    async (ctx) => {
      const { owner, repo_name, collaborator } = accountParams(ctx.params);
      const client = giteaClientForRequest(ctx);
      // The host answers a permission lookup for any account, with that
      // account's email and last login, so a ledger admin could read any
      // user's profile by naming them. Answer only for the owner and actual
      // collaborators; everyone else, existing or not, gets the same 404.
      if (collaborator.toLowerCase() !== owner.toLowerCase()) {
        try {
          await client.repos.repoCheckCollaborator(
            owner,
            repo_name,
            collaborator,
          );
        } catch (error) {
          if (isGiteaNotFound(error)) {
            throw new NotFoundError(`Collaborator '${collaborator}'`);
          }
          throw error;
        }
      }
      const res = await client.repos.repoGetRepoPermissions(
        owner,
        repo_name,
        collaborator,
      );
      const p = res.data as {
        permission?: string;
        role_name?: string;
        user?: User;
      };
      const projected: LedgerCollaboratorPermission = {
        permission: p.permission ?? null,
        role_name: p.role_name ?? null,
        user: p.user ? toUserPublic(p.user) : null,
      };
      ctx.body = successResponse(projected);
    },
  );

  // operationId: addOrUpdateLedgerCollaborator — PUT /collaborators/{o}/{r}/{collaborator}
  router.put(
    "/collaborators/:owner/:repo_name/:collaborator",
    authMiddleware,
    async (ctx) => {
      const body = (ctx.request.body ?? {}) as {
        permission?: "read" | "write" | "admin" | null;
      };
      const { owner, repo_name, collaborator } = accountParams(ctx.params);
      const client = giteaClientForRequest(ctx);
      await client.repos.repoAddCollaborator(owner, repo_name, collaborator, {
        permission: body.permission ?? undefined,
      });
      ctx.body = successResponse(null);
    },
  );

  // operationId: deleteLedgerCollaborator — DELETE /collaborators/{o}/{r}/{collaborator}
  router.delete(
    "/collaborators/:owner/:repo_name/:collaborator",
    authMiddleware,
    async (ctx) => {
      const { owner, repo_name, collaborator } = accountParams(ctx.params);
      const client = giteaClientForRequest(ctx);
      await client.repos.repoDeleteCollaborator(owner, repo_name, collaborator);
      ctx.body = successResponse(null);
    },
  );
}
