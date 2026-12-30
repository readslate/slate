import { useEffect, useState, type FormEvent } from "react";
import { appApi, errorMessage, type ArticleDTO } from "@/lib/api";
import type { ArticleMetadataInput } from "@/lib/article";
import { dateInputValue, formatDate, formatReadTime } from "@/lib/format";

interface ArticleDetailsDialogProps {
  articleId: string;
  onClose: () => void;
  onUpdated: (article: ArticleDTO) => void;
}

export function ArticleDetailsDialog({ articleId, onClose, onUpdated }: ArticleDetailsDialogProps) {
  const [article, setArticle] = useState<ArticleDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<ArticleMetadataInput>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void appApi.getArticle(articleId).then(
      (loaded) => {
        if (cancelled) return;
        setArticle(loaded);
        setLoading(false);
      },
      (err: unknown) => {
        if (cancelled) return;
        setError(errorMessage(err));
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [articleId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (saving) return;
      if (editing) {
        setEditing(false);
        setForm(undefined);
        setError(null);
      } else onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editing, onClose, saving]);

  function startEditing() {
    if (!article) return;
    setForm({
      title: article.title,
      author: article.authors.join(", "),
      siteName: article.site,
      publishedAt: dateInputValue(article.publishedAt),
    });
    setError(null);
    setEditing(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || saving) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await appApi.updateArticleMetadata(articleId, form);
      setArticle(updated);
      setForm(undefined);
      setEditing(false);
      onUpdated(updated);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function reset() {
    if (!article || saving) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await appApi.resetArticleMetadata(articleId);
      setArticle(updated);
      setForm(undefined);
      setEditing(false);
      onUpdated(updated);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const original = article ? article.canonicalUrl || article.url : "";
  const savedDate = article ? formatDate(article.createdAt) : undefined;
  const publishedDate = article ? formatDate(article.publishedAt) : undefined;
  const readingTime = article
    ? formatReadTime(Math.ceil(article.readingTimeSeconds / 60))
    : undefined;

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div
        className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-lg border border-border bg-surface p-6 shadow-lg"
        role="dialog"
        aria-modal="true"
        aria-label="Article details"
        aria-busy={loading || saving}
      >
        <h2 className="text-xl font-semibold">Article details</h2>

        {loading && !article ? (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        ) : !article ? (
          <>
            {error && (
              <p role="alert" className="mt-4 text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            <div className="mt-5 flex justify-end">
              <button type="button" className="toolbar-button" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        ) : editing && form ? (
          <form onSubmit={(event) => void save(event)} className="mt-5 grid gap-4">
            <label className="grid gap-1 text-sm">
              <span className="text-muted">Title</span>
              <input
                autoFocus
                required
                value={form.title}
                disabled={saving}
                onChange={(event) => setForm({ ...form, title: event.target.value })}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm disabled:opacity-60"
              />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-muted">Author</span>
              <input
                value={form.author}
                disabled={saving}
                onChange={(event) => setForm({ ...form, author: event.target.value })}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm disabled:opacity-60"
              />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-muted">Site name</span>
              <input
                value={form.siteName}
                disabled={saving}
                onChange={(event) => setForm({ ...form, siteName: event.target.value })}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm disabled:opacity-60"
              />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-muted">Published date</span>
              <input
                type="date"
                value={form.publishedAt}
                disabled={saving}
                onChange={(event) => setForm({ ...form, publishedAt: event.target.value })}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm disabled:opacity-60"
              />
            </label>
            {error && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            <div className="mt-1 flex flex-wrap items-center justify-end gap-2">
              {article.hasMetadataEdits && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void reset()}
                  className="mr-auto rounded-md px-3 py-2 text-sm text-muted transition-colors hover:text-foreground disabled:opacity-60"
                >
                  Reset to original
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setForm(undefined);
                  setError(null);
                }}
                disabled={saving}
                className="rounded-md px-3 py-2 text-sm text-muted transition-colors hover:text-foreground disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                {saving ? "Saving…" : "Save changes"}
              </button>
            </div>
          </form>
        ) : article ? (
          <>
            <dl className="mt-4 grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-3 text-sm">
              <dt className="text-muted">Title</dt>
              <dd className="font-medium wrap-anywhere">{article.title || "Untitled"}</dd>
              <dt className="text-muted">Author</dt>
              <dd className="wrap-anywhere">{article.authors.join(", ") || "Not set"}</dd>
              <dt className="text-muted">Site name</dt>
              <dd className="wrap-anywhere">{article.site || "Not set"}</dd>
              <dt className="text-muted">Published</dt>
              <dd>{publishedDate ?? "Not set"}</dd>
              <dt className="text-muted">Original link</dt>
              <dd className="wrap-anywhere">
                {original ? (
                  <a
                    href={original}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-4 hover:text-accent"
                  >
                    {original}
                  </a>
                ) : (
                  "Not set"
                )}
              </dd>
              <dt className="text-muted">Saved</dt>
              <dd>{savedDate ?? "Unknown"}</dd>
              <dt className="text-muted">Reading time</dt>
              <dd>{readingTime ? `${readingTime}` : "Unknown"}</dd>
              <dt className="text-muted">Highlights</dt>
              <dd>{article.highlightCount}</dd>
            </dl>
            {error && (
              <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md px-3 py-2 text-sm text-muted transition-colors hover:text-foreground"
              >
                Close
              </button>
              <button
                type="button"
                autoFocus
                onClick={startEditing}
                className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90"
              >
                Edit details
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
