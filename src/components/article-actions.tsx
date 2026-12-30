import { useId, useRef, useState, type KeyboardEvent } from "react";
import { errorMessage } from "@/lib/api";
import { useSingleKeyShortcuts } from "@/lib/shortcut-preferences";
import { Icon } from "./icons";

export type ActionArticle = { id: string; title: string };

export interface ArticleActionHandlers {
  archived: boolean;
  busy: boolean;
  moveArticle: (id: string) => Promise<void>;
  confirmDelete: (article: ActionArticle, trigger: HTMLButtonElement) => void;
  openDetails: (article: ActionArticle, trigger: HTMLButtonElement) => void;
}

export function ArticleActions({
  article,
  archived,
  busy,
  moveArticle,
  confirmDelete,
  openDetails,
}: ArticleActionHandlers & {
  article: ActionArticle;
}) {
  const id = useId();
  const singleKeyShortcuts = useSingleKeyShortcuts();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");

  function positionMenu() {
    const popup = menu.current;
    const anchor = trigger.current?.getBoundingClientRect();
    if (!popup || !anchor) return;
    const { offsetWidth, offsetHeight } = popup;
    const above = anchor.bottom + 4 + offsetHeight > window.innerHeight - 8;
    popup.style.left = `${Math.max(8, anchor.right - offsetWidth)}px`;
    popup.style.top = `${above ? Math.max(8, anchor.top - offsetHeight - 4) : anchor.bottom + 4}px`;
    popup.querySelector("button")?.focus({ preventScroll: true });
  }

  function navigateMenu(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next: number;
    switch (event.key) {
      case "ArrowDown":
        next = (current + 1) % buttons.length;
        break;
      case "ArrowUp":
        next = (current + buttons.length - 1) % buttons.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = buttons.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    buttons[next]?.focus();
  }

  async function move() {
    setError("");
    menu.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
    try {
      await moveArticle(article.id);
    } catch (error) {
      setError(errorMessage(error));
    }
  }

  return (
    <div className="article-actions">
      <button
        ref={trigger}
        type="button"
        className="toolbar-button size-8"
        aria-label={`Actions for ${article.title}`}
        title="Article actions"
        aria-haspopup="menu"
        popoverTarget={id}
        data-action-article={article.id}
        data-article-title={article.title}
        disabled={busy}
      >
        <Icon name="ellipsis" />
      </button>
      <div
        ref={menu}
        id={id}
        className="article-menu"
        role="menu"
        aria-label="Article actions"
        tabIndex={-1}
        popover="auto"
        onToggle={(event) => {
          if (event.newState === "open") positionMenu();
        }}
        onKeyDown={navigateMenu}
      >
        <button type="button" role="menuitem" onClick={() => void move()}>
          <span>{archived ? "Move to Library" : "Archive"}</span>
          {singleKeyShortcuts && <kbd aria-hidden="true">e</kbd>}
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            menu.current?.hidePopover();
            if (trigger.current) openDetails(article, trigger.current);
          }}
        >
          <span>Edit details</span>
          {singleKeyShortcuts && <kbd aria-hidden="true">i</kbd>}
        </button>
        <button
          type="button"
          role="menuitem"
          className="text-red-600 dark:text-red-400"
          onClick={() => {
            menu.current?.hidePopover();
            if (trigger.current) confirmDelete(article, trigger.current);
          }}
        >
          <span>Delete</span>
          {singleKeyShortcuts && <kbd aria-hidden="true">#</kbd>}
        </button>
      </div>
      {error && (
        <p className="article-action-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
