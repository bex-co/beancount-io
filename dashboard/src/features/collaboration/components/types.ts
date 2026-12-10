import type { SearchUser } from "@/graphql/definitions";
import type { CollaboratorPermissionType } from "@/common/lib/beancount/collaborator-access";

export type { CollaboratorPermissionType };

export interface InviteFailure {
  username: string;
  /** The draft's sign-in notice covers invitations paused by the session. */
  reason: string | null;
}

export type HandleInviteFunc = (
  users: SearchUser[],
  permission: CollaboratorPermissionType,
) => Promise<InviteFailure[]>;
