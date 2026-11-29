import { useEffect, useState } from "react";
import { appApi, errorMessage, type ArticleDTO } from "@/lib/api";

interface AddArticleDialogProps {
  open: boolean;
  onClose: () => void;
  onSaved: (article: ArticleDTO) => void;
}

export function AddArticleDialog({ open, onClose, onSaved }: AddArticleDialogProps) {
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fresh state each time the dialog opens.
  useEffect(() => {
    if (open) {
      setUrl("");
      setError(null);
      setSaving(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed || saving) return;

    if (!/^https?:\/\//i.test(trimmed)) {
      setError("Enter a full URL starting with http:// or https://");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const saved = await appApi.saveArticle(trimmed);
      onSaved(saved);
      onClose();
    } catch (err) {
      const msg = errorMessage(err);
      setError(/already saved/i.test(msg) ? "This article is already in your library." : msg);
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={() => !saving && onClose()}
    >
      <div
        className="w-full max-w-md rounded-lg border border-border bg-surface p-6 shadow-lg"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Add article"
      >
        <h2 className="font-serif text-xl">Add article</h2>
        <p className="mt-1 text-sm text-muted">Paste a link to save it for later.</p>

        <form onSubmit={submit} className="mt-5">
          <input
            autoFocus
            type="url"
            inputMode="url"
            placeholder="https://example.com/post"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={saving}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none placeholder:text-muted/70 focus:border-accent disabled:opacity-60"
          />
          {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}

          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-md px-3 py-2 text-sm text-muted transition-colors hover:text-foreground disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !url.trim()}
              className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save article"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
