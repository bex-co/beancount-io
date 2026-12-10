export function isOauthInteractionUid(uid: string): boolean {
  return uid.length > 0 && uid.length <= 128 && !/[^A-Za-z0-9_-]/.test(uid);
}
