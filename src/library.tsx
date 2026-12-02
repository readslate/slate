import { KeyboardHelp } from "@/components/keyboard-help";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DeleteArticleDialog } from "@/components/delete-article-dialog";
import type { ActionArticle, ArticleActionHandlers } from "@/components/article-actions";
import { LibraryItem } from "@/components/library-item";
import { AddArticleDialog } from "@/components/add-article-dialog";
import { Icon, Sidebar } from "@/components/sidebar";
import { appApi, errorMessage, type ArticleListItem } from "@/lib/api";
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
  const lastArticle = useRef<string | undefined>(undefined);
  const currentView = useRef({ articleId, archived, home, articles });
  const focused = Boolean(articleId && focus);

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
    if (deleteTarget || helpOpen || !returnFocus.current) return;
    returnFocus.current.focus({ preventScroll: true });
    returnFocus.current = null;
  }, [deleteTarget, helpOpen]);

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

  async function updateArticle(id: string, operation: () => Promise<void>) {
    if (pending.current) return;
    const origin = currentView.current;
    pending.current = true;
    setBusy(true);
    try {
      await operation();
      const view = currentView.current;
      if (view.home === origin.home) {
        const index = view.articles?.findIndex(article => article.id === id) ?? -1;
        if (index >= 0 || view.articleId === id) {
          setList(current => current?.archived === view.archived
            ? { ...current, articles: current.articles.filter(article => article.id !== id) }
            : current);
          setFocusAfterAction({ home: view.home, index: Math.max(0, index), id });
        }
      }
      if (view.articleId === id) navigate(view.home, { replace: true });
      void load(view.archived);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function confirmDelete(article: ActionArticle, trigger: HTMLElement) {
    setDeleteError("");
    setDeleteTarget({ ...article, trigger });
  }

  const actions: ArticleActionHandlers = {
    archived,
    busy,
    moveArticle: id => updateArticle(id, () => appApi.setArticleArchived(id, !archived)),
    confirmDelete,
  };

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const { key } = event;
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
          addOpen || deleteTarget || helpOpen || document.querySelector(":popover-open")) return;

      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || active.isContentEditable ||
          active.closest("input, textarea, select, [role=textbox]")) return;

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

      if (key === "Enter" && inList && row?.dataset.articleId) {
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
        else void actions.moveArticle(id).catch(err => setShortcutError(errorMessage(err)));
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  async function deleteArticle() {
    if (!deleteTarget || pending.current) return;
    setDeleteError("");
    try {
      await updateArticle(deleteTarget.id, () => appApi.deleteArticle(deleteTarget.id));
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
      <Sidebar onAddClick={openAddDialog} archived={archived} />
      <section
        ref={library}
        className="library-pane"
        aria-label={collection}
      >
        <header className="library-heading">
          <h1 tabIndex={-1}>{collection}</h1>
        </header>
        <div className="library-scroll" tabIndex={-1}>
          <div className="library-list">
            {!articles ? (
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
      <AddArticleDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onSaved={() => load(currentView.current.archived)}
      />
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
