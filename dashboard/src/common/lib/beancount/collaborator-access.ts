export type CollaboratorPermissionType = "read" | "write" | "admin";

export type CollaboratorAccess = ReadonlyMap<
  string,
  CollaboratorPermissionType | null
>;

export function collaboratorAccessByUsername(
  collaborators: readonly { login: string | null; permission: string | null }[],
): CollaboratorAccess {
  const access = new Map<string, CollaboratorPermissionType | null>();
  for (const { login, permission } of collaborators) {
    if (!login) continue;
    const knownPermission =
      permission === "read" || permission === "write" || permission === "admin"
        ? permission
        : null;
    access.set(login.toLowerCase(), knownPermission);
  }
  return access;
}
