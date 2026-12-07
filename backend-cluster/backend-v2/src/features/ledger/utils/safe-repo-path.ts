import { BadUserInputError } from "@/shared/errors";

/** Refuse `path` for breaking `rule`, quoting it (w23-routine/054, w31-routine/137). */
function refusePath(path: string, field: string, rule: string): never {
  throw new BadUserInputError(
    `File path ${JSON.stringify(path)} ${rule}`,
    field,
  );
}

/**
 * Reject repo-relative paths that could change the Gitea URL endpoint after
 * downstream URL parsing, and paths inside `.git`, which Gitea refuses at any
 * depth and in any case. Ledger-v2 repeats this check at its own boundary;
 * keeping it here prevents unsafe values from crossing the service boundary
 * and refuses dry runs that never reach Gitea (w23-routine/027).
 *
 * Each refusal quotes the path and names the rule it broke. MCP carries the
 * message but not `field`, so the quoted value is what tells an agent which of
 * `oldPath` and `newPath`, or which `files[]` entry, to fix (w31-routine/137).
 */
export function assertSafeRepoPath(
  path: unknown,
  field = "path",
): asserts path is string {
  if (typeof path !== "string" || path.length === 0) {
    throw new BadUserInputError("File path must not be empty", field);
  }
  const rule = unsafeRepoPathRule(path);
  if (rule) refusePath(path, field, rule);
}

/**
 * The rule a non-empty `path` breaks under {@link assertSafeRepoPath}, worded
 * to follow the quoted path, or `undefined` when it breaks none. A path that
 * came from the ledger rather than the call is refused with its own message
 * (w31-routine/152), so the rules are readable apart from the throw.
 */
export function unsafeRepoPathRule(path: string): string | undefined {
  if (path.includes("\0")) return "contains a NUL (U+0000) character";
  if (path.includes("\\")) return 'uses "\\": separate folders with "/"';
  if (path.startsWith("/"))
    return 'starts with "/": write it relative to the ledger root';
  if (path.endsWith("/")) return 'ends with "/": remove the trailing "/"';
  const segments = path.split("/");
  if (segments.includes("")) return 'has an empty part: remove the doubled "/"';
  if (segments.some((segment) => segment === "." || segment === ".."))
    return 'has a "." or ".." part: write it relative to the ledger root';
  if (segments.some((segment) => segment.toLowerCase() === ".git"))
    return "is inside .git, which can't be read or written";
  return undefined;
}

/** Windows device names, with or without an extension. */
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

/**
 * A path for a file being created: safe ({@link assertSafeRepoPath}) and
 * portable. A committed name with a control character, a bidi override, a
 * Windows-reserved character or device name, a segment ending in `.` or a
 * space, or a segment over 255 bytes made the ledger fail to clone on Windows,
 * display under another name, or resist an `include` (w23-routine/054). Only new paths
 * are held to it, so a file already named that way stays readable and
 * deletable.
 */
export function assertPortableRepoPath(path: unknown, field = "path"): void {
  assertSafeRepoPath(path, field);
  const rule = unportableRepoPathRule(path);
  if (rule) refusePath(path, field, rule);
}

/**
 * The portability rule a safe `path` breaks under
 * {@link assertPortableRepoPath}, worded like {@link unsafeRepoPathRule}, or
 * `undefined` when it breaks none. A receipt folder named by the ledger's
 * option is refused with its own message (w31-routine/153).
 */
export function unportableRepoPathRule(path: string): string | undefined {
  if (/[\p{Cc}\u2028\u2029]/u.test(path)) return "contains a control character";
  if (/\p{Bidi_Control}/u.test(path))
    return "contains a bidirectional text control";
  if (/[<>:"|?*]/.test(path))
    return 'contains one of <>:"|?*, which Windows cannot store';
  for (const segment of path.split("/")) {
    if (/[. ]$/.test(segment)) return "has a part ending in a dot or a space";
    if (DEVICE_NAME.test(segment))
      return `uses the Windows device name "${segment}"`;
    if (Buffer.byteLength(segment, "utf8") > 255)
      return "has a part longer than 255 bytes";
  }
  return undefined;
}

/**
 * Percent-encode each segment of a repository-relative path while keeping `/`
 * separators, for URL templates such as Gitea's `repoGetContents` that
 * interpolate `filepath` directly into the request path.
 */
export function encodeRepoPath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}
