import { useLayoutEffect, useRef } from "react";

export function DeleteArticleDialog({
  title,
  busy,
  error,
  onCancel,
  onDelete,
}: {
  title: string;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    cancel.current?.focus();
    return () => modal?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="delete-article-title"
      aria-describedby="delete-article-description"
      className="delete-article-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <h2 id="delete-article-title" className="text-xl font-semibold">
        Delete article?
      </h2>
      <p id="delete-article-description" className="mt-2 text-sm wrap-anywhere text-muted">
        “{title}” and its highlights will be permanently removed from Slate.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button
          ref={cancel}
          type="button"
          className="toolbar-button"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onDelete}
          className="rounded-md bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-60"
        >
          {busy ? "Deleting…" : "Delete article"}
        </button>
      </div>
    </dialog>
  );
}
