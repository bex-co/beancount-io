import "../english";
import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { RelatedLinks } from "@/common/components/related-links";
import {
  useState,
  useEffect,
  useCallback,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
} from "react";
import { QueryShellDocument } from "@/graphql/definitions";
import {
  type QueryShellQuery,
  type QueryShellQueryVariables,
} from "@/graphql/definitions";
import { useLazyQuery } from "@apollo/client/react";
import { useParams, useNavigate, useSearch } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { MonacoEditor as Editor } from "@/common/components/monaco-editor";
import type * as monacoType from "monaco-editor";
import { useIsDarkTheme } from "@/common/providers/theme-provider";
import { createLedgerId } from "@/common/lib/utils/encode";
import { useTranslations } from "@/common/hooks/use-translations";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { lostReadError } from "@/common/hooks/use-read-failure";
import { useQueryHistory } from "../hooks/use-query-history";
import { QueryResultCard } from "../components/query-result-card";
import { BQL_LANGUAGE_ID, registerBqlLanguage } from "../lib/bql-language";
import { useLedger } from "@/common/providers/ledger-provider";
import { useRootContext } from "@/common/hooks/use-root-context";
import { track } from "@/common/analytics";
import {
  BQL_QUERY_SNIPPETS,
  bqlQuerySnippetFilterText,
  bqlQuerySnippetRange,
  shouldOfferBqlQuerySnippets,
} from "../lib/bql-completion-snippets";

const DEFAULT_QUERY = "select * from accounts";

/**
 * The longest query, URI-encoded, that the page keeps in its address. The
 * dashboard's server refuses a request line and headers over 16 KiB with 431,
 * and the proxies in front answer 502 or 520, so a longer query left an
 * address that no longer loaded; this leaves room for cookies (w5/1431).
 */
const ADDRESS_QUERY_LIMIT = 8000;
const fitsAddress = (query: string) =>
  encodeURIComponent(query).length <= ADDRESS_QUERY_LIMIT;

interface CachedResult {
  data: QueryShellQuery["queryShell"];
  error?: Error;
  /** `data` is from before a change of the ledger: it is being read again, or
   * that has failed. */
  outdated?: { error?: Error };
}

export default function LedgerQueryPage() {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/query",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const { ledgerName: ledgerDisplayName } = useLedger();
  const navigate = useNavigate({
    from: "/ledger/$ledgerOwner/$ledgerName/query",
  });
  const searchParams = useSearch({
    from: "/ledger/$ledgerOwner/$ledgerName/query",
  });
  const urlQuery = searchParams.query;

  const openingQuery = () =>
    urlQuery?.trim() ? urlQuery.trim() : DEFAULT_QUERY;
  const [queryText, setQueryText] = useState(openingQuery);
  // The last text this page put in the editor itself: the opening or linked
  // query, a run, a chosen snippet. Editor text that differs from it was
  // typed here and is lost by leaving, so leaving asks first (w3-routine/675).
  const [pageQuery, setPageQuery] = useState(openingQuery);
  const typedQuery =
    queryText.trim() !== "" && queryText.trim() !== pageQuery.trim();
  // The query the page last put in the editor was too long for the address,
  // which then holds no query.
  const queryOutOfAddress =
    !fitsAddress(pageQuery) && pageQuery.trim() !== urlQuery?.trim();
  const isDarkTheme = useIsDarkTheme();
  // Signed-in history is keyed by user id: one browser can serve several
  // users in turn, and sign-out must not leak queries to the next visitor.
  const { userProfile } = useRootContext();
  const { history, addQuery, removeQuery } = useQueryHistory(userProfile?.id);
  // The URL's query is the one startup runs. Until it heads the history, no
  // other stored card opens itself on mount, since opening an unread card
  // runs it (w4/1098).
  const [startupQuery, setStartupQuery] = useState(
    () => urlQuery?.trim() || null,
  );
  if (startupQuery !== null && history[0] === startupQuery) {
    setStartupQuery(null);
  }

  // Cache for query results
  const [resultsCache, setResultsCache] = useState<
    Record<string, CachedResult>
  >({});

  const [executeQuery] = useLazyQuery<
    QueryShellQuery,
    QueryShellQueryVariables
  >(QueryShellDocument, {
    // An explicit run reads the ledger now; another editor may have changed
    // it since the last identical query (w4/234). Nor does Apollo repeat the
    // last query on a Refresh or after a write, when its card may be closed or
    // gone: the page repeats those that are open.
    fetchPolicy: "no-cache",
    nextFetchPolicy: "standby",
  });

  // Track all in-flight queries to prevent double execution and show loading state
  const [executingQueries, setExecutingQueries] = useState<Set<string>>(
    new Set(),
  );
  const { run: runExecute, pending: submitting } = usePendingAction();
  const [resultStatus, setResultStatus] = useState<
    { run: number; message: string }[]
  >([]);
  const nextRun = useRef(0);

  const ledgerIdRef = useRef(ledgerId);
  ledgerIdRef.current = ledgerId;

  // Monaco language features are process-global; dispose page registrations
  // when this editor goes away so Journal→Back does not stack duplicate snippets.
  const monacoDisposablesRef = useRef<monacoType.IDisposable[]>([]);

  useEffect(() => {
    return () => {
      for (const disposable of monacoDisposablesRef.current) {
        disposable.dispose();
      }
      monacoDisposablesRef.current = [];
    };
  }, []);

  // Track queries we've already executed to prevent double-firing from URL sync
  const executedQueriesRef = useRef<Set<string>>(new Set());

  // The latest repeat of each query that no run has replaced since.
  const repeats = useRef(new Map<string, symbol>());

  const executeQueryAndCache = useCallback(
    async (query: string) => {
      if (!query.trim()) return;

      const requestLedgerId = ledgerId;
      track("bql_query_executed", {});

      // Add to history and mark as executing atomically before the async call.
      // This prevents the onToggle handler from firing a duplicate execution
      // when isInitiallyOpen opens the <details> element.
      addQuery(query);
      repeats.current.delete(query);
      setExecutingQueries((prev) => new Set(prev).add(query));

      try {
        const result = await executeQuery({
          variables: {
            ledgerId: requestLedgerId,
            query: query.trim(),
          },
        }).retain();

        // A ledger switch (or remount) must not accept a late previous result.
        if (ledgerIdRef.current !== requestLedgerId) {
          return;
        }

        if (result.error) {
          setResultsCache((prev) => ({
            ...prev,
            [query]: {
              data: null,
              error: result.error as Error,
            },
          }));
          return;
        }

        const data = result.data?.queryShell ?? null;
        if (data) setResultsCache((prev) => ({ ...prev, [query]: { data } }));
        return data;
      } catch (err) {
        if (ledgerIdRef.current !== requestLedgerId) {
          return;
        }
        setResultsCache((prev) => ({
          ...prev,
          [query]: {
            data: null,
            error: err as Error,
          },
        }));
      } finally {
        if (ledgerIdRef.current === requestLedgerId) {
          setExecutingQueries((prev) => {
            const next = new Set(prev);
            next.delete(query);
            return next;
          });
        }
      }
    },
    [executeQuery, ledgerId, addQuery],
  );

  // The ledger has changed since a result was read. One on screen is read
  // again in its place, and stays until then: this is no run of the reader's,
  // so the history and the address do not change. Any other result is dropped,
  // and its query runs when its card is opened (w31-routine/743).
  const handleOutdatedResult = async (query: string, open: boolean) => {
    const repeat = Symbol();
    repeats.current.set(query, repeat);
    // Its row count is that of the old answer.
    setResultStatus([]);
    const replace = (next: (shown: CachedResult) => CachedResult | undefined) =>
      setResultsCache(({ [query]: shown, ...others }) => {
        const result = shown && next(shown);
        return result ? { ...others, [query]: result } : others;
      });
    if (!open) {
      replace(() => undefined);
      return;
    }

    replace((shown) => ({ ...shown, outdated: {} }));
    const { data, error } = await executeQuery({
      variables: { ledgerId, query: query.trim() },
      // Not the answer to a request from before the change.
      context: { queryDeduplication: false },
    })
      .retain()
      .catch((cause: Error) => ({ data: undefined, error: cause }));
    if (repeats.current.get(query) !== repeat) return;

    replace((shown) => {
      if (!error) return { data: data?.queryShell ?? null };
      // As on the other pages (`useReadFailure`): a failure keeps the result
      // and is reported, and a refusal takes its place. So does any failure
      // for an empty one, which would go on saying that there is nothing.
      const { table } = shown.data ?? {};
      const lost = lostReadError({
        data: table?.rows.length === 0 ? null : shown.data,
        error: error as Error,
      });
      return lost
        ? { data: null, error: lost }
        : { ...shown, outdated: { error: error as Error } };
    });
  };

  // Use a ref so the useEffect doesn't depend on executeQueryAndCache's identity
  const executeRef = useRef(executeQueryAndCache);
  executeRef.current = executeQueryAndCache;

  // Drop prior-ledger result/execution state when the ledger identity changes
  // (remountDeps also resets this on the route; keep the page self-contained).
  useEffect(() => {
    setResultsCache({});
    setExecutingQueries(new Set());
    setResultStatus([]);
    executedQueriesRef.current = new Set();
    repeats.current.clear();
  }, [ledgerId]);

  const submitQuery = useCallback(
    async (rawQuery: string) => {
      const q = rawQuery.trim();
      if (!q) return;
      const run = ++nextRun.current;
      setResultStatus([]);
      // Too long a query leaves the address bare rather than unloadable: it
      // still runs and heads the history, which a reload opens instead. The
      // previous query stays out too, or a reload would run what was not
      // just run.
      const inAddress = fitsAddress(q);
      // Mark as executed so the URL useEffect won't re-execute it; a query
      // kept out of the address never reaches that effect.
      if (inAddress) executedQueriesRef.current.add(q);
      setPageQuery(q);

      // Update URL for bookmarkability. The page stays, with the editor and
      // whatever is typed next, so this is no departure to ask about.
      void navigate({
        to: ".",
        search: inAddress ? { query: q } : {},
        replace: true,
        ignoreBlocker: true,
      });

      const result = await executeQueryAndCache(q);
      // Errors already have an alert in their result card. A successful
      // empty response is null, so it still gets a status message.
      if (result === undefined || ledgerIdRef.current !== ledgerId) return;
      const message =
        result?.resultType === "table" && result.table
          ? t("bql.rowCount", { count: result.table.rows.length })
          : result?.resultType === "text" && result.text?.contents
            ? t("bql.textResultStatus")
            : t("bql.emptyResultStatus");
      // A new child announces even when a repeat has the same row count.
      // If pending requests settle together, both results get a child.
      setResultStatus((previous) => [...previous, { run, message }]);
    },
    [navigate, executeQueryAndCache, ledgerId, t],
  );

  // Keep the latest submitter for Monaco's one-shot onMount command registration
  const submitQueryRef = useRef(submitQuery);
  submitQueryRef.current = submitQuery;

  // Auto-execute query from URL on mount, when the bookmarked query changes,
  // or when the ledger identity changes while the query text is retained.
  useEffect(() => {
    if (urlQuery && urlQuery.trim()) {
      const q = urlQuery.trim();
      // This page's own submission reaching the URL: it already ran, and the
      // editor may hold a newer draft typed while the navigation finished.
      // Tidy only the submitted text itself (w4/989).
      if (executedQueriesRef.current.has(q)) {
        executedQueriesRef.current.delete(q);
        setQueryText((current) => (current.trim() === q ? q : current));
        return;
      }
      setQueryText(q);
      setPageQuery(q);
      void executeRef.current(q);
    }
  }, [urlQuery, ledgerId]);

  const editorRef = useRef<monacoType.editor.IStandaloneCodeEditor | null>(
    null,
  );

  // Monaco's model can be ahead of `queryText`: a paste and an immediate
  // Enter on this button land before React re-renders with the change. Run
  // what the editor holds, as the shortcut does (w4/1004).
  const handleSubmit = () => {
    const text = editorRef.current?.getValue() ?? queryText;
    setQueryText(text);
    void runExecute(() => submitQuery(text));
  };

  // Tab leaves the editor (tabFocusMode), but with the suggestion list open
  // and no row chosen it stopped on the list first. Close the list, so Tab
  // goes straight to the next control; a chosen row still takes Tab
  // (w5/1325).
  const closeUnchosenSuggestions = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab" || event.ctrlKey || event.altKey || event.metaKey)
      return;
    const list = event.currentTarget.querySelector(".suggest-widget.visible");
    if (list && !list.querySelector(".monaco-list-row.focused")) {
      editorRef.current?.trigger("keyboard", "hideSuggestWidget", null);
    }
  };

  // Returned, so a card's retry stays busy until its read settles.
  const handleExecuteFromHistory = (query: string) =>
    executeQueryAndCache(query);

  // Deleting a card unmounts the focused Delete button. Hand focus to the
  // card that takes its place, else the one before it, else the editor
  // (w4/988). Only a deletion arms this; running a query reorders history
  // without moving focus (w4/253).
  const historyListRef = useRef<HTMLDivElement>(null);
  const focusAfterDelete = useRef<number | null>(null);
  useLayoutEffect(() => {
    const index = focusAfterDelete.current;
    if (index === null) return;
    focusAfterDelete.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const summaries =
      historyListRef.current?.querySelectorAll<HTMLElement>("summary") ?? [];
    const card = summaries[Math.min(index, summaries.length - 1)];
    if (card) card.focus();
    else editorRef.current?.focus();
  }, [history]);

  const handleDeleteQuery = (query: string) => {
    focusAfterDelete.current = history.indexOf(query);
    removeQuery(query);
    // Also remove from results cache
    setResultsCache((prev) => {
      const updated = { ...prev };
      delete updated[query];
      return updated;
    });
  };

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={t("page.bql.query")}
        description={t("common.pageDescription.query", {
          ledgerName: ledgerDisplayName ?? ledgerName,
        })}
      />
      <div role="status" aria-atomic="false" className="sr-only">
        {resultStatus.map(({ run, message }) => (
          <p key={run}>{message}</p>
        ))}
      </div>
      <div className="overflow-clip rounded-xl border bg-card shadow-sm print:overflow-visible">
        <div
          className="overflow-hidden print:hidden"
          onKeyDownCapture={closeUnchosenSuggestions}
        >
          <Editor
            ariaLabel={t("bql.queryEditorLabel")}
            height="200px"
            defaultLanguage={BQL_LANGUAGE_ID}
            value={queryText}
            onChange={(value) => setQueryText(value || "")}
            onMount={(editor, monaco: typeof monacoType) => {
              editorRef.current = editor;
              // Add keyboard shortcut for executing query
              editor.addCommand(
                monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter,
                () => {
                  const text = editor.getValue();
                  setQueryText(text);
                  void submitQueryRef.current(text);
                },
              );

              // BQL's own language: block comments only, so the comment
              // shortcut never emits the `--` the engine rejects.
              const languageDisposables = registerBqlLanguage(monaco);

              // Add Beancount-specific keywords
              const completionProvider =
                monaco.languages.registerCompletionItemProvider(
                  BQL_LANGUAGE_ID,
                  {
                    provideCompletionItems: (model, position) => {
                      const word = model.getWordUntilPosition(position);
                      if (
                        !shouldOfferBqlQuerySnippets(
                          model.getValue(),
                          word.word,
                        )
                      ) {
                        return { suggestions: [] };
                      }
                      const range = bqlQuerySnippetRange(
                        position.lineNumber,
                        word,
                      );
                      const suggestions = BQL_QUERY_SNIPPETS.map((snippet) => ({
                        label: snippet.label,
                        filterText: bqlQuerySnippetFilterText(snippet.label),
                        kind: monaco.languages.CompletionItemKind.Snippet,
                        insertText: snippet.insertText,
                        documentation: snippet.documentation,
                        range,
                      }));
                      return { suggestions };
                    },
                  },
                );

              for (const disposable of monacoDisposablesRef.current) {
                disposable.dispose();
              }
              monacoDisposablesRef.current = [
                ...languageDisposables,
                completionProvider,
              ].filter(Boolean) as monacoType.IDisposable[];

              editor.onDidDispose(() => {
                if (editorRef.current === editor) editorRef.current = null;
                for (const disposable of monacoDisposablesRef.current) {
                  disposable.dispose();
                }
                monacoDisposablesRef.current = [];
              });

              // Monaco can finish loading after the reader has moved on, to
              // a bookmarked query's result, say; taking focus then sent
              // their next key to the editor (w4/974). Focus it only while
              // nothing else has focus.
              const active = document.activeElement;
              if (!active || active === document.body) editor.focus();
            }}
            options={{
              // Tab and Shift+Tab leave the editor for the controls around
              // it, as in Entry Context (w5/1145); the page focuses the
              // editor on load, where Tab used to indent and trap the
              // keyboard (w5/1325).
              tabFocusMode: true,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              wordWrap: "on",
              lineNumbers: "on",
              folding: false,
              glyphMargin: false,
              lineDecorationsWidth: 10,
              lineNumbersMinChars: 3,
              overviewRulerLanes: 0,
              renderLineHighlight: "none",
              occurrencesHighlight: "off",
              selectionHighlight: false,
              fontSize: 14,
              fontFamily:
                "var(--font-mono), Monaco, 'Cascadia Code', Consolas, monospace",
              padding: { top: 16, bottom: 16 },
              suggest: {
                showKeywords: true,
                showSnippets: true,
                // A list that opens as the reader types has no row chosen,
                // so Enter adds a new line instead of replacing the query
                // with its first row; Arrow Down or Ctrl+Space chooses one
                // (w5/1324).
                selectionMode: "never",
              },
              quickSuggestions: {
                other: true,
                comments: false,
                strings: false,
              },
            }}
            theme={isDarkTheme ? "vs-dark" : "light"}
          />
        </div>
        <pre
          dir="ltr"
          className="hidden px-4 py-4 font-mono text-sm wrap-anywhere whitespace-pre-wrap print:block"
        >
          {queryText}
        </pre>
        {/* A typed query keeps the page when the session ends: it says so
            here instead of going to sign-in and losing it (w5/1441). */}
        {typedQuery && (
          <div className="border-t px-4 pt-3 empty:hidden">
            <DraftSessionNotice />
          </div>
        )}
        {queryOutOfAddress && (
          <p className="border-t px-4 py-3 text-xs text-muted-foreground">
            {t("bql.queryTooLongForAddress")}
          </p>
        )}
        <div
          tabIndex={-1}
          className="flex flex-col gap-3 border-t bg-muted/20 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="hidden text-xs text-muted-foreground pointer-fine:block">
            {t("bql.queryShortcutHint")}
          </p>
          <Button
            onClick={handleSubmit}
            loading={submitting || executingQueries.size > 0}
            disabled={!queryText.trim()}
            className="w-full sm:ms-auto sm:w-auto sm:min-w-36 pointer-coarse:min-h-11"
          >
            {t("bql.executeQuery")}
          </Button>
        </div>
      </div>

      {history.length > 0 && (
        <div className="space-y-4">
          <h2 className="text-base font-semibold tracking-tight">
            {t("bql.queryHistory")}
          </h2>
          <div ref={historyListRef} className="space-y-3">
            {history.map((query, index) => {
              const cached = resultsCache[query];

              return (
                <QueryResultCard
                  // The query string is unique in history; keying by it keeps a card
                  // (and its focus and open state) when running it reorders the list
                  // (w4/253).
                  key={query}
                  query={query}
                  result={cached?.data || null}
                  error={cached?.error}
                  loading={executingQueries.has(query)}
                  outdated={cached?.outdated}
                  isInitiallyOpen={
                    index === 0 &&
                    (startupQuery === null || query === startupQuery)
                  }
                  onExecute={handleExecuteFromHistory}
                  onDelete={handleDeleteQuery}
                  onOutdated={handleOutdatedResult}
                />
              );
            })}
          </div>
        </div>
      )}

      {history.length === 0 && (
        <div className="rounded-xl border border-dashed bg-muted/10 px-6 py-10 text-center space-y-4">
          <p className="text-sm text-muted-foreground">
            {t("bql.noQueryHistory")}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {BQL_QUERY_SNIPPETS.filter(
              (snippet) =>
                snippet.label.toLowerCase() !== queryText.trim().toLowerCase(),
            )
              .slice(0, 3)
              .map((snippet) => (
                <Button
                  key={snippet.label}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="font-mono text-xs"
                  onClick={() => {
                    const clean = snippet.insertText.replace(
                      /\$\{\d+:?([^}]*)\}/g,
                      "$1",
                    );
                    setQueryText(clean);
                    setPageQuery(clean);
                    editorRef.current?.focus();
                  }}
                >
                  {snippet.label}
                </Button>
              ))}
          </div>
        </div>
      )}

      <PageDraftGuard dirty={typedQuery} />

      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.journal"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/journal`,
          },
          {
            label: t("common.smartImport"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/import`,
          },
          {
            label: t("common.relatedLinks.statistics"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/statistics`,
          },
        ]}
      />
    </LedgerPage>
  );
}
