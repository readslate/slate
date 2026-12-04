import { KeyboardHelp } from "@/components/keyboard-help";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DeleteArticleDialog } from "@/components/delete-article-dialog";
import type { ActionArticle, ArticleActionHandlers } from "@/components/article-actions";
import { LibraryItem } from "@/components/library-item";
import { AddArticleDialog } from "@/components/add-article-dialog";
import { Icon, Sidebar } from "@/components/sidebar";
import { appApi, errorMessage, type ArticleListItem } from "@/lib/api";
import { useArticleSearch } from "@/lib/use-article-search";
import { Outlet, useMatch, useNavigate } from "react-router-dom";

export default function Workspace() {
  const archived = Boolean(useMatch("/archive/*"));
  const libraryRead = useMatch("/read/:id");
  const archiveRead = useMatch("/archive/read/:id");
  const articleId = (archived ? archiveRead : libraryRead)?.params.id;
  const home = archived ? "/archive" : "/";
  const collection = archived ? "Archive" : "Library";
  const [list, setList] = useState<{ archived: boolean; articles: ArticleListItem[]; error?: string }>();
  const articles = list?.archived === archived ? list.articles : undefined;
  const listError = list?.archived === archived ? list.error : undefined;
  const lastRequest = useRef(0);
  const [addOpen, setAddOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const search = useArticleSearch(searchOpen);
  const searchInput = useRef<HTMLInputElement>(null);
  const focusSearch = useRef(false);
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);

  const load = useCallback(async (isArchived: boolean) => {
    const request = ++lastRequest.current;
    try {
      const articles = await appApi.listArticles(isArchived);
      if (request === lastRequest.current) setList({ archived: isArchived, articles });
    } catch (err) {
      if (request === lastRequest.current) {
        setList({ archived: isArchived, articles: [], error: errorMessage(err) });
      }
    }
  }, []);

  useEffect(() => {
    void load(archived);
    return () => { lastRequest.current++; };
  }, [archived, load]);

  const [focus, setFocus] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [deleteTarget, setDeleteTarget] = useState<ActionArticle & { trigger: HTMLElement }>();
  const [deleteError, setDeleteError] = useState("");
  const returnFocus = useRef<HTMLElement>(null);
  const [focusAfterAction, setFocusAfterAction] = useState<{ home: string; index: number; id: string }>();
  const library = useRef<HTMLElement>(null);
  const reader = useRef<HTMLElement>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [shortcutError, setShortcutError] = useState("");
  const keyboardOpen = useRef<string | undefined>(undefined);
  const navigate = useNavigate();
  const closeButton = useRef<HTMLButtonElement>(null);
  const focusButton = useRef<HTMLButtonElement>(null);
  const themeButton = useRef<HTMLButtonElement>(null);
  const lastArticle = useRef<string | undefined>(undefined);
  const currentView = useRef({ articleId, archived, home, articles });
  const focused = Boolean(articleId && focus);

  function openSearch() {
    focusSearch.current = true;
    setSearchFocusRequest(request => request + 1);
    setFocus(false);
    setSearchOpen(true);
    reader.current?.querySelector<HTMLButtonElement>('[aria-label="Close highlights"]')?.click();
    if (articleId && window.matchMedia("(width < 960px)").matches) navigate(home);
    else if (searchInput.current?.getClientRects().length) {
      searchInput.current.focus();
      focusSearch.current = false;
    }
  }

  function closeSearch() {
    focusSearch.current = false;
    setSearchOpen(false);
    search.setQuery("");
  }

  useLayoutEffect(() => {
    currentView.current = { articleId, archived, home, articles };
  }, [articleId, archived, home, articles]);

  useLayoutEffect(() => {
    const previous = lastArticle.current;
    const selected = articleId ?? previous;
    const row = selected ? library.current?.querySelector<HTMLAnchorElement>(
      `[data-article-id="${CSS.escape(selected)}"]`,
    ) : null;
    if (!articleId && previous) {
      setFocus(false);
      row?.focus({ preventScroll: true });
    } else if (articleId && (keyboardOpen.current === articleId || (!previous && !library.current?.getClientRects().length))) {
      keyboardOpen.current = undefined;
      closeButton.current?.focus({ preventScroll: true });
    }
    if (row) row.scrollIntoView({ block: "nearest" });
    lastArticle.current = articleId;
  }, [articleId, articles, focused]);

  useLayoutEffect(() => {
    if (focusSearch.current && searchInput.current?.getClientRects().length) {
      searchInput.current.focus();
      focusSearch.current = false;
    }
  }, [searchOpen, articleId, focused, searchFocusRequest]);

  useLayoutEffect(() => {
    if (addOpen || deleteTarget || helpOpen || !returnFocus.current) return;
    returnFocus.current.focus({ preventScroll: true });
    returnFocus.current = null;
  }, [addOpen, deleteTarget, helpOpen]);

  useLayoutEffect(() => {
    if (!focusAfterAction) return;
    if (focusAfterAction.home === home && articleId !== focusAfterAction.id) {
      const rows = library.current?.querySelectorAll<HTMLElement>("[data-article-id]");
      const next = rows?.[focusAfterAction.index] ?? rows?.[focusAfterAction.index - 1];
      if (next) {
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: "nearest" });
      } else {
        const heading = library.current?.querySelector("h1");
        const target = heading?.getClientRects().length
          ? heading
          : library.current?.querySelector<HTMLElement>(".library-scroll");
        target?.focus({ preventScroll: true });
      }
      setFocusAfterAction(undefined);
    } else if (focusAfterAction.home !== home) {
      setFocusAfterAction(undefined);
    }
  }, [articleId, focusAfterAction, home]);

  useEffect(() => {
    if (!focus) return;
    const narrow = window.matchMedia("(width < 960px)");
    const exitOnNarrow = () => {
      if (narrow.matches) setFocus(false);
    };
    narrow.addEventListener("change", exitOnNarrow);
    return () => narrow.removeEventListener("change", exitOnNarrow);
  }, [focus]);

  async function updateArticle(id: string, operation: () => Promise<void>, deleting = false) {
    if (pending.current) return;
    const origin = currentView.current;
    pending.current = true;
    setBusy(true);
    try {
      await operation();
      const view = currentView.current;
      if (view.home === origin.home) {
        const index = searchOpen
          ? search.items.findIndex(article => article.id === id)
          : view.articles?.findIndex(article => article.id === id) ?? -1;
        if (index >= 0 || view.articleId === id) {
          setList(current => current?.archived === view.archived
            ? { ...current, articles: current.articles.filter(article => article.id !== id) }
            : current);
          if (!searchOpen || deleting) setFocusAfterAction({ home: view.home, index: Math.max(0, index), id });
        }
      }
      if (view.articleId === id) navigate(view.home, { replace: true });
      void load(view.archived);
      search.refresh(deleting ? id : undefined);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function confirmDelete(article: ActionArticle, trigger: HTMLElement) {
    setDeleteError("");
    setDeleteTarget({ ...article, trigger });
  }

  function articleActions(isArchived: boolean): ArticleActionHandlers {
    return {
      archived: isArchived,
      busy,
      moveArticle: id => updateArticle(id, () => appApi.setArticleArchived(id, !isArchived)),
      confirmDelete,
    };
  }

  const actions = articleActions(archived);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const { key } = event;
      if (event.defaultPrevented || event.isComposing || deleteTarget || helpOpen ||
          document.querySelector(":popover-open")) return;

      const active = document.activeElement;
      if (key.toLowerCase() === "k" && event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
        if (reader.current?.querySelector(".highlight-trash")) return;
        event.preventDefault();
        if (!event.repeat && !addOpen) {
          returnFocus.current = active instanceof HTMLElement ? active : null;
          openAddDialog();
        }
        return;
      }
      if (addOpen) return;
      if (key.toLowerCase() === "d" && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey) {
        if (reader.current?.querySelector(".highlight-trash")) return;
        event.preventDefault();
        if (!event.repeat) themeButton.current?.click();
        return;
      }
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (!(active instanceof HTMLElement)) return;
      if (searchOpen && key === "Escape" && !event.repeat && library.current?.contains(active)) {
        event.preventDefault();
        closeSearch();
        document.querySelector<HTMLButtonElement>('[aria-label="Search articles"]')?.focus();
        return;
      }
      if (active.isContentEditable || active.closest("input, textarea, select, [role=textbox]")) return;

      const inList = library.current?.contains(active);
      const inReader = reader.current?.contains(active);
      const row = active.closest<HTMLAnchorElement>("[data-article-id]");

      if (key === "F11" && focusButton.current?.getClientRects().length) {
        event.preventDefault();
        if (!event.repeat) {
          setFocus(current => !current);
          if (!inReader) focusButton.current.focus({ preventScroll: true });
        }
        return;
      }

      if (key === "Escape" && inReader && articleId) {
        const closeHighlights = reader.current?.querySelector<HTMLButtonElement>('[aria-label="Close highlights"]');
        if (closeHighlights) {
          event.preventDefault();
          closeHighlights.click();
        } else if (!event.repeat && window.getSelection()?.isCollapsed !== false) {
          event.preventDefault();
          navigate(home);
        }
        return;
      }
      if (window.getSelection()?.isCollapsed === false) return;

      if ((key === "j" || key === "k") && (inList || !articleId) && library.current?.getClientRects().length) {
        const rows = Array.from(library.current.querySelectorAll<HTMLAnchorElement>("[data-article-id]"));
        const current = row ? rows.indexOf(row) : -1;
        const index = current < 0 ? (key === "j" ? 0 : rows.length - 1)
          : Math.max(0, Math.min(rows.length - 1, current + (key === "j" ? 1 : -1)));
        const next = rows[index];
        if (!next) return;
        event.preventDefault();
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: "nearest" });
        return;
      }
      if (event.repeat) return;

      if (key === "/") {
        event.preventDefault();
        openSearch();
      } else if (key === "Enter" && inList && row?.dataset.articleId) {
        event.preventDefault();
        if (row.dataset.articleId === articleId) closeButton.current?.focus({ preventScroll: true });
        else {
          keyboardOpen.current = row.dataset.articleId;
          row.click();
        }
      } else if (key === "?") {
        event.preventDefault();
        returnFocus.current = active;
        setHelpOpen(true);
      } else if ((key === "e" || key === "#") && !pending.current) {
        const scope = inReader ? reader.current : inList ? row?.closest("li") : null;
        const target = scope?.querySelector<HTMLElement>("[data-action-article]");
        const id = target?.dataset.actionArticle;
        if (!target || !id) return;
        event.preventDefault();
        setShortcutError("");
        if (key === "#") confirmDelete({ id, title: target.dataset.articleTitle ?? "Untitled" }, active);
        else {
          const membership = inReader ? archived : searchOpen
            ? search.items.find(item => item.id === id)?.archived ?? archived
            : archived;
          void articleActions(membership).moveArticle(id).catch(err => setShortcutError(errorMessage(err)));
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  async function deleteArticle() {
    if (!deleteTarget || pending.current) return;
    setDeleteError("");
    try {
      await updateArticle(deleteTarget.id, () => appApi.deleteArticle(deleteTarget.id), true);
      setDeleteTarget(undefined);
    } catch (err) {
      setDeleteError(errorMessage(err));
    }
  }

  function openAddDialog() {
    setAddOpen(true);
  }

  return (
    <div className="workspace" data-reading={Boolean(articleId)} data-focus={focused}>
      <Sidebar onAddClick={openAddDialog} archived={archived} searching={searchOpen}
        onSearch={openSearch} onCollection={closeSearch} themeButtonRef={themeButton} />
      <section
        ref={library}
        className="library-pane"
        aria-label={searchOpen ? "Search" : collection}
      >
        {searchOpen ? (
          <div className="border-b border-border p-2">
            <input ref={searchInput} aria-label="Search saved articles" type="search" placeholder="Search articles…"
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus:border-accent"
              value={search.query} onChange={event => search.setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  library.current?.querySelector<HTMLAnchorElement>("[data-article-id]")?.focus();
                }
              }} />
          </div>
        ) : (
          <header className="library-heading">
            <h1 tabIndex={-1}>{collection}</h1>
          </header>
        )}
        <div className="library-scroll" tabIndex={-1}>
          <div className="library-list">
            {searchOpen ? (
              <>
                {search.error ? (
                  <div className="space-y-2 p-3">
                    <p role="alert" className="text-sm text-red-600 dark:text-red-400">{search.error}</p>
                    <button className="toolbar-button" onClick={() => search.refresh()}>Retry</button>
                  </div>
                ) : search.items.length ? (
                  <ul className="divide-y divide-border" aria-label="Search results" aria-busy={search.loading}>
                    {search.items.map(item => (
                      <LibraryItem key={item.id} item={item} actions={articleActions(item.archived)} showArchive />
                    ))}
                  </ul>
                ) : (
                  <p role="status" className="px-3 py-4 text-sm text-muted">
                    {search.loading ? "Searching…" : search.term ? "No matching articles." : "Search by title, site, or article text."}
                  </p>
                )}
              </>
            ) : !articles ? (
              <p className="text-sm text-muted">Loading…</p>
            ) : listError ? (
              <div className="space-y-2">
                <p className="text-sm text-red-600 dark:text-red-400">{listError}</p>
                <button
                  onClick={() => load(archived)}
                  className="rounded-md bg-accent-soft px-3 py-2 text-sm font-medium transition-colors hover:bg-foreground/10"
                >
                  Retry
                </button>
              </div>
            ) : articles.length > 0 ? (
              <ul className="divide-y divide-border">
                {articles.map((item) => (
                  <LibraryItem key={item.id} item={item} actions={actions} />
                ))}
              </ul>
            ) : archived ? (
              <p className="px-3 py-4 text-sm text-muted">No archived articles yet.</p>
            ) : (
              <EmptyLibrary onAddClick={openAddDialog} />
            )}
          </div>
        </div>
      </section>
      <main ref={reader} className="reader-pane" aria-label="Reader">
        {articleId ? (
          <Outlet context={{ actions, controls: <>
            <button ref={closeButton} className="toolbar-button size-9" aria-label="Close article"
              title="Close article (Esc)" aria-keyshortcuts="Escape" onClick={() => navigate(home)}>
              <Icon name="close" />
            </button>
            <button ref={focusButton} className="toolbar-button focus-toggle" aria-pressed={focused}
              title={focused ? "Exit focus (F11)" : "Focus (F11)"} aria-keyshortcuts="F11"
              onClick={() => setFocus(current => !current)}>
              <Icon name={focused ? "restore" : "focus"} /> {focused ? "Exit focus" : "Focus"}
            </button>
          </> }} />
        ) : (
          <p className="m-auto text-sm text-muted">Select an article to read.</p>
        )}
      </main>

      {shortcutError && <p className="highlight-feedback" role="alert">{shortcutError}</p>}
      {helpOpen && <KeyboardHelp onClose={() => setHelpOpen(false)} />}
      {deleteTarget && (
        <DeleteArticleDialog title={deleteTarget.title} busy={busy} error={deleteError}
          onCancel={() => {
            returnFocus.current = deleteTarget.trigger;
            setDeleteTarget(undefined);
          }}
          onDelete={deleteArticle} />
      )}
      {addOpen && (
        <AddArticleDialog
          onClose={() => setAddOpen(false)}
          onSaved={() => { void load(currentView.current.archived); search.refresh(); }}
        />
      )}
    </div>
  );
}

function EmptyLibrary({ onAddClick }: { onAddClick: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border px-8 py-20 text-center">
      <h2 className="font-serif text-xl">Nothing here yet</h2>
      <p className="mt-2 max-w-sm text-sm text-muted">
        Save your first article and it will show up here, ready to read
        whenever you are.
      </p>
      <button
        onClick={onAddClick}
        className="mt-6 rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90"
      >
        Add your first article
      </button>
    </div>
  );
}
