import { useLayoutEffect, useRef } from "react";

const shortcuts = [
  ["Ctrl+K", "Add article"],
  ["Ctrl+,", "Open settings"],
  ["j / k", "Next or previous article in the list"],
  ["j / k or ↑ / ↓", "Move between Contents or Highlights items"],
  ["j / k or ↑ / ↓", "Move between paragraphs in the reader"],
  ["h", "Highlight the current paragraph"],
  ["N", "Add or edit a note on the focused highlight"],
  ["Ctrl+Delete", "Remove the focused highlight"],
  ["Enter", "Open the focused article"],
  ["e", "Archive or move to Library"],
  ["#", "Delete with confirmation"],
  ["i", "Show article details"],
  [".", "Open article actions menu"],
  ["[", "Toggle article contents"],
  ["]", "Toggle highlights"],
  ["F11", "Toggle fullscreen"],
  ["Escape", "Dismiss the current layer"],
  ["/", "Search saved articles"],
  ["Alt+Shift+D", "Toggle light and dark mode"],
  ["?", "Show keyboard shortcuts"],
];

export function KeyboardHelp({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="delete-article-dialog"
      aria-labelledby="keyboard-help-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="keyboard-help-title" className="text-xl font-semibold">
        Keyboard shortcuts
      </h2>
      <dl className="mt-4 grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-sm">
        {shortcuts.map(([key, description]) => (
          <div key={key} className="contents">
            <dt>
              <kbd className="rounded bg-background px-1.5 py-0.5 text-xs">{key}</kbd>
            </dt>
            <dd>{description}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 flex justify-end">
        <button type="button" className="toolbar-button" autoFocus onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
}
