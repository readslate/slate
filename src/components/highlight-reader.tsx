import { useListNavigation } from "@/lib/use-list-navigation";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { ArticleContent } from "./article-content";
import { Icon } from "./icons";
import { collectHeadings, type ContentsHeading } from "./reader-contents";
import { appApi, errorMessage } from "@/lib/api";
import type { Highlight } from "@/lib/article";
import { highlightWidthBounds } from "@/lib/highlight-width";
import { paintHighlights, textStream } from "@/lib/highlights";
import { paragraphHighlight, selectedPassage, type Passage } from "@/lib/selection";
import { useSingleKeyShortcuts } from "@/lib/shortcut-preferences";

interface Props {
  articleId: string;
  contentHtml: string;
  panel: boolean;
  onHeadings: (headings: ContentsHeading[]) => void;
  contents: ReactNode;
  highlightsLatest: boolean;
  closePanel: () => void;
  header: ReactNode;
  toolbar: ReactNode;
  width: number;
  onWidthChange: (width: number) => void;
  scrollRef: RefObject<HTMLDivElement | null>;
}

interface HighlightMenu {
  id: string;
  mark: HTMLElement;
  x: number;
  y: number;
}

function HighlightRow({
  item,
  busy,
  loading,
  singleKeyShortcuts,
  onJump,
  onRemove,
  onSaveNote,
}: {
  item: Highlight;
  busy: boolean;
  loading: boolean;
  singleKeyShortcuts: boolean;
  onJump: () => void;
  onRemove: (id: string) => void;
  onSaveNote: (id: string, note: string) => Promise<void>;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const noteInput = useRef<HTMLTextAreaElement>(null);
  const [editingNote, setEditingNote] = useState(false);
  const [draft, setDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState("");

  useEffect(() => {
    if (!editingNote) return;
    const input = noteInput.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }, [editingNote]);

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

  function navigateMenu(event: ReactKeyboardEvent<HTMLDivElement>) {
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    );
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

  function editNote() {
    menu.current?.hidePopover();
    if (editingNote) {
      noteInput.current?.focus({ preventScroll: true });
      return;
    }
    setDraft(item.note ?? "");
    setNoteError("");
    setEditingNote(true);
  }

  function cancelNote() {
    if (savingNote) return;
    setEditingNote(false);
    setDraft(item.note ?? "");
    setNoteError("");
    trigger.current?.focus({ preventScroll: true });
  }

  async function saveNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingNote) return;
    setSavingNote(true);
    setNoteError("");
    try {
      await onSaveNote(item.id, draft);
      setEditingNote(false);
      trigger.current?.focus({ preventScroll: true });
    } catch (err) {
      setNoteError(errorMessage(err));
    } finally {
      setSavingNote(false);
    }
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLLIElement>) {
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.repeat ||
      menu.current?.matches(":popover-open")
    )
      return;
    const target = event.target;
    if (
      !(target instanceof HTMLElement) ||
      target.isContentEditable ||
      target.closest("input, textarea, select, [role=textbox]")
    )
      return;
    if (
      singleKeyShortcuts &&
      event.key.toLowerCase() === "n" &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      if (busy || loading || savingNote) return;
      event.preventDefault();
      event.stopPropagation();
      editNote();
      return;
    }
    if (
      event.key === "Delete" &&
      event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey
    ) {
      if (busy || loading || savingNote) return;
      event.preventDefault();
      event.stopPropagation();
      onRemove(item.id);
    }
  }

  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <li data-highlight-row={item.id} className="highlight-entry py-3" onKeyDown={handleKeyDown}>
      <button data-list-item className="highlight-quote" disabled={!item.resolved} onClick={onJump}>
        {item.selectedText}
      </button>
      {!item.resolved && <p>Passage unavailable</p>}
      {item.note && !editingNote && <p className="highlight-note">{item.note}</p>}
      {editingNote && (
        <form className="highlight-note-editor" onSubmit={(event) => void saveNote(event)}>
          <textarea
            ref={noteInput}
            rows={3}
            aria-label="Highlight note"
            placeholder="Add a note"
            value={draft}
            readOnly={savingNote}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape" && !savingNote) {
                event.preventDefault();
                event.stopPropagation();
                cancelNote();
              } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            className="w-full resize-y rounded-md border border-border bg-background px-2.5 py-2 text-sm placeholder:text-muted"
          />
          {noteError && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {noteError}
            </p>
          )}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={savingNote}
              onClick={cancelNote}
              className="rounded-md px-2.5 py-1.5 text-xs text-muted transition-colors hover:text-foreground disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingNote}
              className="rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {savingNote ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      )}
      <div className="highlight-actions">
        <button
          ref={trigger}
          type="button"
          className="toolbar-button size-8"
          aria-label={`Actions for highlight: ${item.selectedText}`}
          title="Highlight actions"
          aria-haspopup="menu"
          popoverTarget={id}
          disabled={busy || loading}
        >
          <Icon name="ellipsis" />
        </button>
        <div
          ref={menu}
          id={id}
          className="highlight-menu"
          role="menu"
          aria-label="Highlight actions"
          tabIndex={-1}
          popover="auto"
          onToggle={(event) => {
            if (event.newState === "open") positionMenu();
          }}
          onKeyDown={navigateMenu}
        >
          <button type="button" role="menuitem" disabled={savingNote} onClick={editNote}>
            <span>{item.note ? "Edit note" : "Add note"}</span>
            {singleKeyShortcuts && <kbd aria-hidden="true">N</kbd>}
          </button>
          <button
            type="button"
            role="menuitem"
            className="text-red-600 dark:text-red-400"
            disabled={busy || loading || savingNote}
            onClick={() => {
              menu.current?.hidePopover();
              trigger.current?.focus({ preventScroll: true });
              onRemove(item.id);
            }}
          >
            <span>Delete</span>
            <kbd aria-hidden="true">Ctrl+Del</kbd>
          </button>
        </div>
      </div>
    </li>
  );
}

export function HighlightReader({
  articleId,
  contentHtml,
  panel,
  onHeadings,
  contents,
  highlightsLatest,
  closePanel,
  header,
  toolbar,
  width,
  onWidthChange,
  scrollRef,
}: Props) {
  const body = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const singleKeyShortcuts = useSingleKeyShortcuts();
  const action = useRef<HTMLButtonElement>(null);
  const trash = useRef<HTMLButtonElement>(null);
  const resizeDrag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  const [items, setItems] = useState<Highlight[]>([]);
  const lastLoad = useRef(0);
  const [loading, setLoading] = useState(true);
  const navigation = useListNavigation(panel, loading);
  const listRef = navigation.listRef;
  const focusAfterRemove = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [listError, setListError] = useState("");
  const [actionError, setActionError] = useState("");
  const [removeError, setRemoveError] = useState("");
  const [passage, setPassage] = useState<Passage | null>(null);
  const [menu, setMenu] = useState<HighlightMenu | null>(null);

  const reload = useCallback(async () => {
    const request = ++lastLoad.current;
    setLoading(true);
    setListError("");
    try {
      const highlights = await appApi.listHighlights(articleId);
      if (request === lastLoad.current) setItems(highlights);
    } catch (err) {
      if (request === lastLoad.current) setListError(errorMessage(err));
    } finally {
      if (request === lastLoad.current) setLoading(false);
    }
  }, [articleId]);
  useEffect(() => {
    void reload();
    return () => {
      // Incrementing the request counter invalidates the in-flight request.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      lastLoad.current++;
    };
  }, [reload]);

  useEffect(() => {
    const target = focusAfterRemove.current;
    if (target === null) return;
    focusAfterRemove.current = null;
    const list = listRef.current;
    const quote = target
      ? list?.querySelector<HTMLElement>(
          `[data-highlight-row="${CSS.escape(target)}"] [data-list-item]:not(:disabled)`,
        )
      : null;
    (quote ?? list)?.focus({ preventScroll: true });
  }, [items, listRef]);

  useLayoutEffect(() => {
    const root = content.current;
    onHeadings(root ? collectHeadings(root) : []);
  }, [contentHtml, onHeadings]);

  useLayoutEffect(() => {
    if (content.current) paintHighlights(content.current, items);
  }, [items, contentHtml]);

  useEffect(() => {
    let dragging = false;
    const readSelection = () => {
      if (
        menu ||
        busy ||
        dragging ||
        !content.current ||
        (action.current && document.activeElement === action.current)
      )
        return;
      setPassage(selectedPassage(content.current));
    };
    const down = (event: PointerEvent) => {
      dragging = body.current?.contains(event.target as Node) ?? false;
      if (dragging) setActionError("");
    };
    const up = () => {
      dragging = false;
      readSelection();
    };
    const key = (event: KeyboardEvent) => {
      const button = action.current;
      if (event.key !== "Tab" || event.shiftKey || !button || button.hidden || button.disabled)
        return;
      const active = document.activeElement;
      const reader = body.current?.closest(".reader-scroll");
      if (active !== button && (active === document.body || reader?.contains(active))) {
        event.preventDefault();
        button.focus({ preventScroll: true });
      }
    };
    document.addEventListener("selectionchange", readSelection);
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("selectionchange", readSelection);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("keydown", key);
    };
  }, [busy, menu]);

  useEffect(() => {
    if (!menu) return;
    trash.current?.focus({ preventScroll: true });
    const dismiss = () => setMenu(null);
    const outside = (event: PointerEvent) => {
      if (!trash.current?.contains(event.target as Node)) dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      dismiss();
      menu.mark.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [menu]);

  useLayoutEffect(() => {
    if (!passage) return;
    const position = () => {
      const button = action.current;
      const viewport = body.current?.closest(".reader-scroll")?.getBoundingClientRect();
      if (!button || !viewport) return;
      const rect = passage.range.getBoundingClientRect();
      button.hidden = rect.bottom < viewport.top || rect.top > viewport.bottom;
      button.style.top =
        Math.max(
          viewport.top,
          Math.min(viewport.bottom - button.offsetHeight, rect.top - button.offsetHeight - 4),
        ) + "px";
      button.style.left =
        Math.max(viewport.left, Math.min(viewport.right - button.offsetWidth, rect.left)) + "px";
    };
    position();
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [passage, panel]);

  useLayoutEffect(() => {
    if (actionError && passage && !busy) {
      const selection = window.getSelection();
      if (selection?.isCollapsed) {
        selection.removeAllRanges();
        selection.addRange(passage.range.cloneRange());
      }
    }
  }, [actionError, busy, passage]);

  async function save(target: Pick<Passage, "startOffset" | "endOffset">, clearSelection: boolean) {
    if (busy) return;
    const root = content.current;
    if (!root) return;
    const exact = textStream(root).slice(target.startOffset, target.endOffset);
    setBusy(true);
    setActionError("");
    try {
      const saved = await appApi.createHighlight(
        articleId,
        target.startOffset,
        target.endOffset,
        exact,
      );
      if (!content.current) return;
      setItems((current) => [...current.filter((h) => h.id !== saved.id), saved]);
      if (clearSelection) {
        window.getSelection()?.removeAllRanges();
        setPassage(null);
      }
      await reload();
    } catch (err) {
      if (!content.current) return;
      setActionError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function openHighlightMenu(event: MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element)) return;
    const mark = event.target.closest<HTMLElement>("mark[data-highlight-id]");
    const id = mark?.dataset.highlightId;
    if (!mark || !id) return;
    event.preventDefault();
    if (busy || loading) return;

    const rect = mark.getBoundingClientRect();
    const keyboard = event.clientX === 0 && event.clientY === 0;
    setPassage(null);
    setActionError("");
    window.getSelection()?.removeAllRanges();
    setMenu({
      id,
      mark,
      x: keyboard ? rect.left : event.clientX,
      y: keyboard ? rect.top : event.clientY,
    });
  }

  async function remove(id: string, inline = false) {
    if (busy || loading) return;
    setBusy(true);
    setActionError("");
    setRemoveError("");
    const index = items.findIndex((item) => item.id === id);
    focusAfterRemove.current = inline ? null : ((items[index + 1] ?? items[index - 1])?.id ?? "");
    try {
      await appApi.deleteHighlight(articleId, id);
      if (inline && document.activeElement === trash.current) {
        body.current?.closest<HTMLElement>(".reader-scroll")?.focus({ preventScroll: true });
      }
      setMenu((current) => (current?.id === id ? null : current));
      setItems((current) => current.filter((h) => h.id !== id));
    } catch (err) {
      focusAfterRemove.current = null;
      (inline ? setActionError : setRemoveError)(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveNote(id: string, note: string) {
    const saved = await appApi.updateHighlightNote(articleId, id, note);
    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, note: saved } : item)),
    );
  }

  function jump(id: string) {
    const mark = content.current?.querySelector<HTMLElement>(
      `[data-highlight-id="${CSS.escape(id)}"]`,
    );
    if (window.matchMedia("(width < 960px)").matches) closePanel();
    mark?.scrollIntoView({ block: "center" });
    mark?.focus({ preventScroll: true });
  }

  useEffect(
    () => () => {
      resizeDrag.current = null;
      document.body.classList.remove("resizing-sidebar");
    },
    [],
  );

  function startResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || window.matchMedia("(width < 960px)").matches) return;
    event.preventDefault();
    resizeDrag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width };
    document.body.classList.add("resizing-sidebar");
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events have no active pointer to capture.
    }
  }

  function moveResize(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = resizeDrag.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    onWidthChange(drag.startWidth + drag.startX - event.clientX);
  }

  function endResize(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = resizeDrag.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    resizeDrag.current = null;
    document.body.classList.remove("resizing-sidebar");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function resizeKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const delta = event.key === "ArrowLeft" ? 16 : event.key === "ArrowRight" ? -16 : 0;
    if (!delta) return;
    event.preventDefault();
    onWidthChange(width + delta);
  }

  return (
    <>
      {contents}
      <div className="reader-main">
        {toolbar}
        {/* The focusable reader region handles the paragraph highlight shortcut. */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
        <div
          ref={scrollRef}
          className="reader-scroll"
          tabIndex={0}
          role="region"
          aria-label="Article"
          onKeyDown={(event) => {
            if (
              !singleKeyShortcuts ||
              event.key !== "h" ||
              event.target !== event.currentTarget ||
              event.defaultPrevented ||
              event.repeat ||
              event.nativeEvent.isComposing ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              menu ||
              window.getSelection()?.isCollapsed === false ||
              document.querySelector(
                ':popover-open, [role="dialog"][aria-modal="true"], dialog[open]',
              )
            )
              return;
            const root = content.current;
            const paragraph = root?.querySelector<HTMLElement>("p[data-reader-current]");
            const target = root && paragraph ? paragraphHighlight(root, paragraph) : null;
            if (!target) return;
            event.preventDefault();
            void save(target, false);
          }}
        >
          <article className="reader-page">
            {header}
            <div ref={body} onContextMenu={openHighlightMenu}>
              <ArticleContent ref={content} html={contentHtml} />
            </div>
          </article>
          {passage && (
            <button
              ref={action}
              className="highlight-action"
              disabled={busy || loading}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void save(passage, true)}
            >
              {busy ? "Saving…" : "Highlight"}
            </button>
          )}
          {menu && (
            <button
              ref={trash}
              type="button"
              className="highlight-action highlight-trash"
              aria-label="Delete highlight"
              title="Delete highlight"
              aria-disabled={busy}
              style={{
                left: `clamp(4px, ${menu.x}px, calc(100vw - 40px))`,
                top: `clamp(4px, ${menu.y >= 40 ? menu.y - 40 : menu.y + 4}px, calc(100dvh - 40px))`,
              }}
              onClick={() => void remove(menu.id, true)}
            >
              <Icon name="trash" />
            </button>
          )}
          {actionError && (
            <p className="highlight-feedback" role="alert">
              {actionError}
            </p>
          )}
        </div>
      </div>
      {panel && (
        // The panel receives focus and arrow keys as part of list navigation.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <aside
          ref={listRef}
          onKeyDown={navigation.onKeyDown}
          className="highlight-panel"
          aria-label="Article highlights"
          data-reader-sidebar="highlights"
          data-latest={highlightsLatest}
          tabIndex={-1}
        >
          {/* The separator is focusable and implements keyboard resizing. */}
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
          <div
            className="sidebar-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize highlights sidebar"
            aria-valuemin={highlightWidthBounds.min}
            aria-valuemax={highlightWidthBounds.max}
            aria-valuenow={width}
            tabIndex={0}
            onPointerDown={startResize}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            onPointerCancel={endResize}
            onLostPointerCapture={endResize}
            onDoubleClick={(event) => {
              event.preventDefault();
              onWidthChange(highlightWidthBounds.default);
            }}
            onKeyDown={resizeKeyDown}
          />
          <header className="highlight-heading">
            <h2>Highlights</h2>
          </header>
          <div className="overflow-y-auto p-4">
            {listError ? (
              <div role="alert">
                {listError}{" "}
                <button className="toolbar-button" onClick={() => void reload()}>
                  Retry
                </button>
              </div>
            ) : loading ? (
              <p>Loading…</p>
            ) : !items.length ? (
              <p>No highlights yet.</p>
            ) : null}
            {removeError && <p role="alert">{removeError}</p>}
            <ul className="divide-y divide-border">
              {items.map((item) => (
                <HighlightRow
                  key={item.id}
                  item={item}
                  busy={busy}
                  loading={loading}
                  singleKeyShortcuts={singleKeyShortcuts}
                  onJump={() => jump(item.id)}
                  onRemove={(id) => void remove(id)}
                  onSaveNote={saveNote}
                />
              ))}
            </ul>
          </div>
        </aside>
      )}
    </>
  );
}
