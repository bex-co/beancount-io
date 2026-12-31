import type { ApolloClient, ApolloLink } from "@apollo/client";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { reloadPage } from "@/common/lib/navigation/hard-navigate";
import {
  GetCurrentUserDocument,
  type GetCurrentUserQuery,
} from "@/graphql/definitions";

type SignedInUser = NonNullable<GetCurrentUserQuery["userProfile"]>;

/**
 * What the browser was told about who is signed in, beside the cached answer.
 * "Nobody is signed in" is an answer. "The server could not be asked" is none:
 * the user whom the server named last then stays until it can be asked again
 * (w31-routine/710), unless the session has ended or another may have begun.
 *
 * Only the browser's links write here, so a page rendered on the server never
 * falls back on an earlier answer. Each number is the turn of a request, in
 * the order they were sent, so that a late answer does not undo a newer one.
 */
interface Session {
  /** The newest request. */
  turn: number;
  /** The newest question who is signed in, */
  asked: number;
  /** the newest that was answered, */
  answered: number;
  /** and the newest that could not be. */
  failed: number;
  /** When the session that `user` belongs to was last known to be over. */
  over: number;
  user?: SignedInUser;
  /**
   * Whose page this is: the id of the first user it was told of, also while
   * nobody is signed in. Everything it holds was read or typed for them.
   */
  pageUser?: string;
  /** Somebody else is signed in, and the page makes way for theirs. */
  left?: boolean;
  /** The page has loaded, and the server could not say yet for whom. */
  untold?: boolean;
}

/** The user of a page that the server could not name before a sign-in. */
const UNKNOWN = "";

/** In local storage: the id, and nothing else, of who was last signed in. */
const USER_ID_KEY = "beancount-signed-in-user";

const sessions = new WeakMap<ApolloClient, Session>();
const listeners = new Set<() => void>();
const leaveListeners = new Set<() => void>();

function sessionOf(client: ApolloClient) {
  let session = sessions.get(client);
  if (!session) {
    session = { turn: 0, asked: 0, answered: 0, failed: 0, over: 0 };
    sessions.set(client, session);
  }
  return session;
}

/** The cached answer: a user, null for nobody, or undefined for none. */
function cachedUser(client: ApolloClient) {
  return client.readQuery({ query: GetCurrentUserDocument })?.userProfile;
}

function pageUser(client: ApolloClient) {
  return (sessionOf(client).pageUser ??= cachedUser(client)?.id);
}

/**
 * Keeps who is signed in on this browser. When that changes, the browser tells
 * the other tabs ({@link onUserElsewhere}), whatever has set the cookie: a
 * sign-in through an identity provider is a redirect, with no mutation that
 * could tell them (w31-routine/722).
 */
function keepUserId(id: string | undefined) {
  try {
    if (id) localStorage.setItem(USER_ID_KEY, id);
    else localStorage.removeItem(USER_ID_KEY);
  } catch {
    // Storage is blocked: the other tabs find out when they next ask.
  }
}

/**
 * For a page that has just loaded: whom the server has drawn it for. If it
 * could not say, the page's first answer does ({@link noteUserAnswer}).
 */
export function noteUserOfPage(client: ApolloClient) {
  const user = cachedUser(client);
  sessionOf(client).untold = user === undefined;
  if (user !== undefined) keepUserId(user?.id);
}

/**
 * Calls `listener` when a page in another tab has found somebody signed in
 * whom this page does not take for its signed-in user.
 */
export function onUserElsewhere(client: ApolloClient, listener: () => void) {
  window.addEventListener("storage", ({ key, newValue }) => {
    if (key !== USER_ID_KEY || !newValue) return;
    const { over, answered } = sessionOf(client);
    const signedIn = over <= answered && cachedUser(client) !== null;
    if (!signedIn || pageUser(client) !== newValue) listener();
  });
}

/** Whether these errors say that nobody is signed in, and not that it failed. */
export function sayNobodyIsSignedIn(errors: ApolloLink.Result["errors"]) {
  return !!errors?.some(({ extensions }) => {
    return extensions?.code === "UNAUTHENTICATED";
  });
}

/** Returns the turn of a request that is sent now. */
export function startRequest(client: ApolloClient): number {
  const session = sessionOf(client);
  // A Refresh drops the cached user before it asks again.
  pageUser(client);
  const user = cachedUser(client);
  if (user !== undefined && session.over <= session.answered) {
    session.user = user ?? undefined;
  }
  return ++session.turn;
}

/** Returns the turn of a question who is signed in that is sent now. */
export function startUserRequest(client: ApolloClient): number {
  return (sessionOf(client).asked = startRequest(client));
}

export function noteUserAnswer(
  client: ApolloClient,
  turn: number,
  user: SignedInUser | null,
) {
  const session = sessionOf(client);
  session.pageUser ??= user?.id;
  session.answered = turn;
  if (session.over > turn) return;
  session.user = user ?? undefined;
  // A user is kept once per page, not with each answer: two tabs that were
  // told of two users would make each other ask again, without end.
  if (user && !session.untold) return;
  session.untold = false;
  keepUserId(user?.id);
}

/** Whether `user` is somebody else than the user of this page. */
export function isAnotherUser(client: ApolloClient, user: SignedInUser | null) {
  const mine = pageUser(client);
  return !!user && mine !== undefined && user.id !== mine;
}

/** Whether the session has changed, or was asked about, since that turn. */
export function isOutdated(client: ApolloClient, turn: number) {
  const { over, answered } = sessionOf(client);
  return turn < Math.max(over, answered);
}

/**
 * Somebody else is signed in now. What this document holds of its user, in
 * the cache, in components and in modules, goes with the document. Until the
 * new one is here the page is empty (`RootProvider`), so nothing asks whether
 * to leave a draft, and no further answer arrives (`session-link.ts`).
 */
export function leavePage(client: ApolloClient) {
  sessionOf(client).left = true;
  for (const listener of leaveListeners) listener();
  // After the page was emptied, or its draft would hold the reload.
  setTimeout(reloadPage);
}

export function isPageLeft(client: ApolloClient) {
  return sessions.get(client)?.left === true;
}

export function onPageLeft(listener: () => void) {
  leaveListeners.add(listener);
  return () => void leaveListeners.delete(listener);
}

/** For a page that has dropped all it held, and lets another user sign in. */
export function forgetPageUser(client: ApolloClient) {
  sessionOf(client).pageUser = undefined;
}

/** The server could not be asked: puts back the user whom a Refresh dropped. */
export function noteUserFailure(client: ApolloClient, turn: number) {
  const session = sessionOf(client);
  session.failed = Math.max(session.failed, turn);
  if (session.user && cachedUser(client) === undefined) {
    client.writeQuery({
      query: GetCurrentUserDocument,
      data: { userProfile: session.user },
    });
  }
}

/**
 * The session has ended, or another may have begun. The cached user stays on
 * the page beside a draft, but no failed read keeps or returns them.
 */
export function noteSessionOver(client: ApolloClient) {
  const session = sessionOf(client);
  session.over = ++session.turn;
  session.user = undefined;
}

/**
 * Somebody signed in or out in another tab. Returns whether this concerns the
 * user of this page, who may then no longer be signed in.
 */
export function noteSessionElsewhere(
  client: ApolloClient,
  signedOut: boolean,
): boolean {
  const known = Boolean(pageUser(client));
  // Nobody is signed in on this page, and nobody was or is now.
  if (cachedUser(client) === null && (signedOut || !known)) return false;
  // Whom the server names next may not be the one this page was read for.
  if (!known) sessionOf(client).pageUser = UNKNOWN;
  noteSessionOver(client);
  return known;
}

/** Whether the cached user has to be asked for again before it is used. */
export function mustAskForUser(client: ApolloClient): boolean {
  const session = sessions.get(client);
  return !!session && Math.max(session.failed, session.over) > session.answered;
}

/** Who stays signed in on the page although the server could not be asked. */
export function getKeptUser(client: ApolloClient): SignedInUser | undefined {
  const session = sessions.get(client);
  if (!session || session.over > session.answered) return undefined;
  return cachedUser(client) ?? undefined;
}

/**
 * Whether the server answers again after it could not say who is signed in:
 * `turn` was sent later than that question, and has its answer.
 */
export function canAskForUserAgain(client: ApolloClient, turn: number) {
  const { failed, answered, asked } = sessionOf(client);
  return failed > answered && turn > asked;
}

/**
 * Asks who is signed in. Resolves to whether the session of this page's user
 * has ended, or they are back after nobody was. Without an answer the page
 * stays as it is. An answer that is still under way may be about the session
 * before, so this does not wait for that one.
 */
export async function askForUser(
  client: ApolloClient,
): Promise<"ended" | "back" | undefined> {
  const before = cachedUser(client);
  let user;
  try {
    const { data } = await client.query({
      query: GetCurrentUserDocument,
      fetchPolicy: "network-only",
      context: { queryDeduplication: false },
    });
    user = data?.userProfile;
  } catch (error) {
    const answered =
      CombinedGraphQLErrors.is(error) && sayNobodyIsSignedIn(error.errors);
    if (!answered) return undefined;
  }
  for (const listener of listeners) listener();
  if (before && !user) return "ended";
  return !before && user ? "back" : undefined;
}

/** Calls `listener` after each answer to {@link askForUser}. */
export function onUserAnswer(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
