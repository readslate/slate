import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { LibraryItem } from "@/components/library-item";
import { AddArticleDialog } from "@/components/add-article-dialog";
import { Icon, Sidebar } from "@/components/sidebar";
import { appApi, errorMessage, type ArticleListItem } from "@/lib/api";
import { Outlet, useMatch, useNavigate } from "react-router-dom";

export default function Workspace() {
  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const items = await appApi.listArticles();
      setArticles(items);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const articleId = useMatch("/read/:id")?.params.id;
  const [focus, setFocus] = useState(false);
  const library = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const closeButton = useRef<HTMLButtonElement>(null);
  const lastArticle = useRef<string | undefined>(undefined);
  const focused = Boolean(articleId && focus);

  useLayoutEffect(() => {
    const previous = lastArticle.current;
    const selected = articleId ?? previous;
    const row = selected ? library.current?.querySelector<HTMLAnchorElement>(
      `[data-article-id="${CSS.escape(selected)}"]`,
    ) : null;
    if (!articleId && previous) {
      setFocus(false);
      row?.focus({ preventScroll: true });
    } else if (articleId && !previous && !library.current?.getClientRects().length) {
      closeButton.current?.focus({ preventScroll: true });
    }
    if (row) row.scrollIntoView({ block: "nearest" });
    lastArticle.current = articleId;
  }, [articleId, articles, focused]);

  useEffect(() => {
    if (!focus) return;
    const narrow = window.matchMedia("(width < 960px)");
    const exitOnNarrow = () => {
      if (narrow.matches) setFocus(false);
    };
    narrow.addEventListener("change", exitOnNarrow);
    return () => narrow.removeEventListener("change", exitOnNarrow);
  }, [focus]);

  function openAddDialog() {
    setAddOpen(true);
  }

  return (
    <div className="workspace" data-reading={Boolean(articleId)} data-focus={focused}>
      <Sidebar onAddClick={openAddDialog} />
      <section
        ref={library}
        className="library-pane"
        aria-label="Saved articles"
      >
        <header className="library-heading">
          <h1>Library</h1>
        </header>
        <div className="library-scroll">
          <div className="library-list">
            {loading ? (
              <p className="text-sm text-muted">Loading…</p>
            ) : error ? (
              <div className="space-y-2">
                <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
                <button
                  onClick={load}
                  className="rounded-md bg-accent-soft px-3 py-2 text-sm font-medium transition-colors hover:bg-foreground/10"
                >
                  Retry
                </button>
              </div>
            ) : articles.length > 0 ? (
              <ul className="divide-y divide-border">
                {articles.map((item) => (
                  <LibraryItem key={item.id} item={item} />
                ))}
              </ul>
            ) : (
              <EmptyLibrary onAddClick={openAddDialog} />
            )}
          </div>
        </div>
      </section>
      <main className="reader-pane" aria-label="Reader">
        {articleId ? (
          <>
            <header className="reader-toolbar">
              <button ref={closeButton} className="toolbar-button size-9" aria-label="Close article"
                title="Close article" onClick={() => navigate("/")}>
                <Icon name="close" />
              </button>
              <button className="toolbar-button focus-toggle" aria-pressed={focused} onClick={() => setFocus(!focus)}>
                <Icon name={focused ? "restore" : "focus"} /> {focused ? "Exit focus" : "Focus"}
              </button>
            </header>
            <div key={articleId} className="reader-scroll" tabIndex={0} role="region" aria-label="Article">
              <Outlet />
            </div>
          </>
        ) : (
          <p className="m-auto text-sm text-muted">Select an article to read.</p>
        )}
      </main>

      <AddArticleDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onSaved={() => load()}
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
