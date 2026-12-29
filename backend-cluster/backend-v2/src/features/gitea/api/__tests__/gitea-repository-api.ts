import type http from "node:http";

/** What Gitea's repository API says of a ledger to someone who may push to it. */
export const MAY_PUSH = {
  archived: false,
  permissions: { admin: false, push: true, pull: true },
};

/** What it says to someone who may only read the ledger. */
export const MAY_READ = {
  archived: false,
  permissions: { admin: false, push: false, pull: true },
};

/**
 * Answers `req` if it is the read of Gitea's repository API that a git proxy
 * makes before a push, and says whether it was. For stand-in Giteas, which
 * otherwise speak only git's smart HTTP.
 */
export function answerRepositoryRead(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  repository: object = MAY_PUSH,
): boolean {
  if (!req.url?.startsWith("/api/v1/repos/")) return false;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(repository));
  return true;
}

/** Lets every caller push, for tests whose Gitea is a mock. */
export function mockRepositoryRead(): jest.SpyInstance {
  return jest
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json(MAY_PUSH));
}
