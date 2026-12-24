import { BadUserInputError } from "@/shared/errors";

/**
 * Helpers for `GET /ledgers/search`. Gitea's repo search matches the typed text
 * as ONE substring of the repository name (or description), so "crypto example"
 * never matched `crypto-example`, and an owner matched only through a
 * description (w21/245). The ledger service reads a query as words instead.
 */

/** The words of a query: split on whitespace, empty parts dropped. */
export function searchTerms(q: string | undefined): string[] {
  return (q ?? "").split(/\s+/).filter(Boolean);
}

/** Page size when the caller sends none, as Gitea's own default. */
export const SEARCH_DEFAULT_LIMIT = 20;

/** Page number when the caller sends none: the first page. */
export const SEARCH_DEFAULT_PAGE = 1;

/**
 * The page a ledger search asks for, by the OpenAPI contract every catalog
 * endpoint publishes (`page` a 1-based page number, `limit` a positive page
 * size — the retired Python service's FastAPI schema refused the rest with
 * 422). The multi-word path pages with
 * `matches.slice((page - 1) * limit, page * limit)`, so `page=0` answers an
 * empty page beside real matches, a negative page reads from the result's
 * end, and a non-positive limit empties or shortens the page from its tail.
 * Mirrors backend-v2's GraphQL `assertPageArgs` (w1/205) so the twins refuse
 * the same values with the same messages; the OpenAPI maximum (100) stays
 * unenforced here, as the single-word path leaves it to Gitea.
 */
export function searchPage(
  page: number | undefined,
  limit: number | undefined,
): { page: number; limit: number } {
  const pageNo = page ?? SEARCH_DEFAULT_PAGE;
  if (!Number.isSafeInteger(pageNo) || pageNo < 1) {
    throw new BadUserInputError("page must be a positive integer", "page");
  }
  const size = limit ?? SEARCH_DEFAULT_LIMIT;
  if (!Number.isSafeInteger(size) || size < 1) {
    throw new BadUserInputError("limit must be a positive integer", "limit");
  }
  return { page: pageNo, limit: size };
}

/** Lower-cased, with the characters a ledger name is hyphenated with as spaces. */
export function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .split(/[\s\-_/.]+/)
    .filter(Boolean)
    .join(" ");
}

/**
 * Whether a repository's `owner/name` or description contains `term`, the way
 * a person reads it: "example" is in `open_ledger/crypto-example`, and so is
 * "ledger crypto".
 */
export function repoMatchesTerm(
  repo: { full_name?: string; description?: string | null },
  term: string,
): boolean {
  const wanted = normalizeSearchText(term);
  if (!wanted) return true;
  return normalizeSearchText(
    `${repo.full_name ?? ""} ${repo.description ?? ""}`,
  ).includes(wanted);
}

/**
 * The two sides of a word that can be part of an `owner/name`, the title every
 * surface gives a ledger. Either side may be empty while it is being typed.
 */
export function ledgerPath(
  term: string,
): { owner: string; name: string } | undefined {
  const match = /^([\w.-]*)\/([\w.-]*)$/.exec(term);
  return match ? { owner: match[1], name: match[2] } : undefined;
}

/**
 * What to ask Gitea about a word that is matched literally here: its answer
 * must include every literal match. Gitea reads one `/` as `owner/name`, and
 * there a `_` (any one character) only widens the answer. Any other word is
 * cut to its longest fragment without Gitea's query syntax.
 */
export function literalSearchKeyword(term: string): string | undefined {
  if (ledgerPath(term)) return term;
  const longest = term.split(/[%_,\\/]/u).reduce((best, part) => {
    return part.length > best.length ? part : best;
  }, "");
  return longest || undefined;
}

/**
 * Whether `term` can be a Gitea user or organization name. Only these are
 * looked up as an owner, so a word like "my book" or a path never costs a
 * request.
 */
export function mightBeOwnerName(term: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,38}$/.test(term);
}

/** Keeps the first of repeated ids, in order. */
function dedupeById<T extends { id?: number }>(repos: T[]): T[] {
  const seen = new Set<number | undefined>();
  const out: T[] = [];
  for (const repo of repos) {
    if (repo.id !== undefined && seen.has(repo.id)) continue;
    seen.add(repo.id);
    out.push(repo);
  }
  return out;
}

/** One page of an upstream repository search. */
export interface SearchPage<T> {
  ok: boolean | null;
  data: T[];
}

/**
 * The first `wanted` matches of several upstream searches taken in order:
 * every repository of the first search, then those of the next, repeats
 * dropped and `keep` applied. Each search is read `pageSize` at a time, at
 * most `maxPages` pages.
 *
 * Only the pages the wanted matches can come from are read, and the pages a
 * round needs are requested together rather than one after another. Signed
 * in, Gitea takes about 0.7 s to answer a page of 50 repositories, so reading
 * every page of an owner's ledgers in turn made a search for `open_ledger`
 * take 3–5 s whatever page was asked for (w2/135).
 */
export async function readMatches<T extends { id?: number }>(
  searches: number,
  readPage: (search: number, page: number) => Promise<SearchPage<T>>,
  {
    keep,
    wanted,
    pageSize,
    maxPages,
  }: {
    keep: (repo: T) => boolean;
    wanted: number;
    pageSize: number;
    maxPages: number;
  },
): Promise<{ matches: T[]; ok: boolean | null }> {
  const read = Array.from({ length: searches }, () => ({
    repos: [] as T[],
    pages: 0,
    done: false,
    ok: null as boolean | null,
  }));
  const pagesFor = (count: number) => Math.max(1, Math.ceil(count / pageSize));

  const readMore = async (search: number, count: number): Promise<void> => {
    const state = read[search];
    const first = state.pages + 1;
    const last = Math.min(maxPages, state.pages + count);
    const pages = await Promise.all(
      Array.from({ length: last - first + 1 }, (_, i) =>
        readPage(search, first + i),
      ),
    );
    for (const page of pages) {
      // A short page is the last one; anything read past it is not.
      if (state.done) break;
      state.ok ??= page.ok;
      state.repos.push(...page.data);
      state.pages += 1;
      state.done = page.data.length < pageSize || state.pages >= maxPages;
    }
  };

  // A later search's repositories follow all of an earlier one's, so they
  // count only once every earlier search has been read to its end.
  const matchesSoFar = (): T[] => {
    const repos: T[] = [];
    for (const state of read) {
      repos.push(...state.repos);
      if (!state.done) break;
    }
    return dedupeById(repos).filter(keep);
  };

  await Promise.all(
    read.map((_, search) => readMore(search, pagesFor(wanted))),
  );
  let matches = matchesSoFar();
  while (matches.length < wanted) {
    const search = read.findIndex((state) => !state.done);
    if (search < 0) break;
    await readMore(search, pagesFor(wanted - matches.length));
    matches = matchesSoFar();
  }
  return { matches, ok: read.find((state) => state.ok !== null)?.ok ?? null };
}
