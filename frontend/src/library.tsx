import { useCallback, useEffect, useState } from "react";
import { LibraryItem, type LibraryItemData } from "@/components/library-item";
import { AddArticleDialog } from "@/components/add-article-dialog";
import { Sidebar } from "@/components/sidebar";
import { appApi, errorMessage, type ArticleListItem } from "@/lib/api";

function toItem(a: ArticleListItem): LibraryItemData {
  return {
    id: a.id,
    title: a.title,
    description: a.description,
    publisher: a.publisher,
    authors: a.authors,
    publishedAt: a.publishedAt,
    readingTime: a.readingTime,
    status: a.status,
  };
}

export default function Library() {
  const [articles, setArticles] = useState<LibraryItemData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const items = await appApi.listArticles();
      setArticles(items.map(toItem));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const hasArticles = articles.length > 0;

  return (
    <div className="flex h-dvh flex-col sm:flex-row">
      <Sidebar onAddClick={() => setAddOpen(true)} />

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-10 px-6 py-8 sm:px-8 sm:py-16">
          <div>
            <h1 className="font-serif text-3xl">Library</h1>
            <p className="font-sans text-muted">
              Your saved articles, all in one place.
            </p>
          </div>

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
          ) : hasArticles ? (
            <div>
              {articles.map((item) => (
                <LibraryItem key={item.id} item={item} />
              ))}
            </div>
          ) : (
            <EmptyLibrary onAddClick={() => setAddOpen(true)} />
          )}
        </div>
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
