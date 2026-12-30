import { KeyboardHelp } from "@/components/keyboard-help";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DeleteArticleDialog } from "@/components/delete-article-dialog";
import type { ActionArticle, ArticleActionHandlers } from "@/components/article-actions";
import { LibraryItem } from "@/components/library-item";
import { AddArticleDialog } from "@/components/add-article-dialog";
import { ArticleDetailsDialog } from "@/components/article-details-dialog";
import { Icon } from "@/components/icons";
import { Sidebar } from "@/components/sidebar";
import { SettingsDialog, type SettingsSection } from "@/components/settings-dialog";
import { appApi, errorMessage, type ArticleDTO, type ArticleListItem } from "@/lib/api";
import { useSingleKeyShortcuts } from "@/lib/shortcut-preferences";
import { useTheme } from "@/lib/theme";
import { useArticleSearch } from "@/lib/use-article-search";
import { changeFullscreen } from "@/lib/fullscreen";
import { Outlet, useMatch, useNavigate } from "react-router-dom";

export default function Workspace() {
  const archived = Boolean(useMatch("/archive/*"));
  const libraryRead = useMatch("/read/:id");
  const archiveRead = useMatch("/archive/read/:id");
  const articleId = (archived ? archiveRead : libraryRead)?.params.id;
  const home = archived ? "/archive" : "/";
  const collection = archived ? "Archive" : "Library";
  const [list, setList] = useState<{
    archived: boolean;
    articles: ArticleListItem[];
    error?: string;
  }>();
  const articles = list?.archived === archived ? list.articles : undefined;
  const listError = list?.archived === archived ? list.error : undefined;
  const lastRequest = useRef(0);
  const [addOpen, setAddOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const search = useArticleSearch(searchOpen);
  const searchInput = useRef<HTMLInputElement>(null);
  const focusSearch = useRef(false);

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
    return () => {
      // Incrementing the request counter invalidates the in-flight request.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      lastRequest.current++;
    };
  }, [archived, load]);

  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [deleteTarget, setDeleteTarget] = useState<ActionArticle & { trigger: HTMLElement }>();
  const [deleteError, setDeleteError] = useState("");
  const [detailsTarget, setDetailsTarget] = useState<ActionArticle & { trigger: HTMLElement }>();
  const [articleUpdate, setArticleUpdate] = useState<{ article: ArticleDTO; revision: number }>();
  const returnFocus = useRef<HTMLElement>(null);
  const [focusAfterAction, setFocusAfterAction] = useState<{ home: string; index: number }>();
  const library = useRef<HTMLElement>(null);
  const reader = useRef<HTMLElement>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const lastSettingsSection = useRef<SettingsSection>("appearance");
  const [shortcutError, setShortcutError] = useState("");
  const navigate = useNavigate();
  const { toggleTheme } = useTheme();
  const singleKeyShortcuts = useSingleKeyShortcuts();
  const lastArticle = useRef<string | undefined>(undefined);
  const restoreRow = useRef<string | undefined>(undefined);
  const initialListFocus = useRef(false);
  const currentView = useRef({ articleId, archived, home, articles });
  const windowShortcutPending = useRef(false);

  function openSearch() {
    focusSearch.current = true;
    setSearchOpen(true);
    if (articleId) void navigate(home);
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

  function openSettings(section = lastSettingsSection.current) {
    returnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSettingsSection(section);
  }

  function changeSettingsSection(section: SettingsSection) {
    lastSettingsSection.current = section;
    setSettingsSection(section);
  }

  useLayoutEffect(() => {
    currentView.current = { articleId, archived, home, articles };
  }, [articleId, archived, home, articles]);

  useLayoutEffect(() => {
    const previous = lastArticle.current;
    lastArticle.current = articleId;
    if (articleId && articleId !== previous) {
      restoreRow.current = undefined;
    } else if (!articleId && previous) {
      restoreRow.current = focusSearch.current ? undefined : previous;
    }
  }, [articleId]);

  useLayoutEffect(() => {
    if (!restoreRow.current || (searchOpen ? search.loading : !articles)) return;
    const row = library.current?.querySelector<HTMLAnchorElement>(
      `[data-article-id="${CSS.escape(restoreRow.current)}"]`,
    );
    const target = row ?? library.current?.querySelector<HTMLElement>("h1");
    target?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    restoreRow.current = undefined;
  }, [articleId, articles, searchOpen, search.loading, search.items]);

  useLayoutEffect(() => {
    if (focusSearch.current && searchInput.current?.getClientRects().length) {
      searchInput.current.focus();
      focusSearch.current = false;
    }
  }, [searchOpen, articleId]);

  useLayoutEffect(() => {
    if (
      addOpen ||
      deleteTarget ||
      detailsTarget ||
      helpOpen ||
      settingsSection ||
      !returnFocus.current
    )
      return;
    returnFocus.current.focus({ preventScroll: true });
    returnFocus.current = null;
  }, [addOpen, deleteTarget, detailsTarget, helpOpen, settingsSection]);

  useLayoutEffect(() => {
    const active = document.activeElement;
    if (
      initialListFocus.current ||
      !articles ||
      articleId ||
      searchOpen ||
      addOpen ||
      deleteTarget ||
      detailsTarget ||
      helpOpen ||
      settingsSection ||
      (active !== document.body && active !== library.current?.querySelector("h1"))
    )
      return;
    const first = library.current?.querySelector<HTMLAnchorElement>("[data-article-id]");
    if (!first) return;
    initialListFocus.current = true;
    first.focus({ preventScroll: true });
    first.scrollIntoView({ block: "nearest" });
  }, [
    articles,
    articleId,
    searchOpen,
    addOpen,
    deleteTarget,
    detailsTarget,
    helpOpen,
    settingsSection,
  ]);

  useLayoutEffect(() => {
    if (!focusAfterAction) return;
    if (focusAfterAction.home === home && !articleId) {
      restoreRow.current = undefined;
      const rows = library.current?.querySelectorAll<HTMLElement>("[data-article-id]");
      const next = rows?.[focusAfterAction.index] ?? rows?.[focusAfterAction.index - 1];
      if (next) {
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: "nearest" });
      } else library.current?.querySelector("h1")?.focus({ preventScroll: true });
      setFocusAfterAction(undefined);
    } else if (focusAfterAction.home !== home) {
      setFocusAfterAction(undefined);
    }
  }, [articleId, focusAfterAction, home]);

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
          ? search.items.findIndex((article) => article.id === id)
          : (view.articles?.findIndex((article) => article.id === id) ?? -1);
        if (index >= 0 || view.articleId === id) {
          setList((current) =>
            current?.archived === view.archived
              ? { ...current, articles: current.articles.filter((article) => article.id !== id) }
              : current,
          );
          if (!searchOpen || deleting)
            setFocusAfterAction({ home: view.home, index: Math.max(0, index) });
        }
      }
      if (view.articleId === id) void navigate(view.home, { replace: true });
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

  function openDetails(article: ActionArticle, trigger: HTMLElement) {
    setDetailsTarget({ ...article, trigger });
  }

  function closeDetails() {
    if (!detailsTarget) return;
    returnFocus.current = detailsTarget.trigger;
    setDetailsTarget(undefined);
  }

  function articleUpdated(updated: ArticleDTO) {
    void load(currentView.current.archived);
    search.refresh();
    setArticleUpdate((current) => ({
      article: updated,
      revision: (current?.revision ?? 0) + 1,
    }));
  }

  function articleActions(isArchived: boolean): ArticleActionHandlers {
    return {
      archived: isArchived,
      busy,
      moveArticle: (id) => updateArticle(id, () => appApi.setArticleArchived(id, !isArchived)),
      confirmDelete,
      openDetails,
    };
  }

  const actions = articleActions(archived);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const { key } = event;
      if (
        event.defaultPrevented ||
        event.isComposing ||
        deleteTarget ||
        detailsTarget ||
        helpOpen ||
        settingsSection ||
        document.querySelector(":popover-open")
      )
        return;

      const active = document.activeElement;
      if (
        key.toLowerCase() === "k" &&
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.shiftKey
      ) {
        if (reader.current?.querySelector(".highlight-trash")) return;
        event.preventDefault();
        if (!event.repeat && !addOpen) {
          returnFocus.current = active instanceof HTMLElement ? active : null;
          openAddDialog();
        }
        return;
      }
      if (addOpen) return;
      if (key === "," && event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault();
        if (!event.repeat) openSettings();
        return;
      }
      if (
        key.toLowerCase() === "d" &&
        event.altKey &&
        event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey
      ) {
        if (reader.current?.querySelector(".highlight-trash")) return;
        event.preventDefault();
        if (!event.repeat) toggleTheme();
        return;
      }
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (!(active instanceof HTMLElement)) return;
      if (key === "Escape" || key === "F11") {
        event.preventDefault();
        if (event.repeat) return;
        if (key === "Escape") {
          const selection = window.getSelection();
          const sidebar =
            active.closest<HTMLElement>("[data-reader-sidebar]") ??
            reader.current?.querySelector<HTMLElement>('[data-reader-sidebar][data-latest="true"]');
          const toggle =
            sidebar &&
            reader.current?.querySelector<HTMLButtonElement>(
              `[data-sidebar-toggle="${sidebar.dataset.readerSidebar}"]`,
            );
          if (toggle) {
            toggle.click();
            return;
          }
          if (selection && !selection.isCollapsed) {
            selection.removeAllRanges();
            return;
          }
          if (searchOpen && !articleId && library.current?.contains(active)) {
            closeSearch();
            document.querySelector<HTMLButtonElement>('[aria-label="Search articles"]')?.focus();
            return;
          }
        }
        if (windowShortcutPending.current) return;
        windowShortcutPending.current = true;
        void changeFullscreen(key === "F11")
          .then((handled) => {
            if (
              !handled &&
              key === "Escape" &&
              articleId &&
              currentView.current.articleId === articleId
            ) {
              void navigate(home);
            }
          })
          .catch((error) => setShortcutError(errorMessage(error)))
          .finally(() => {
            windowShortcutPending.current = false;
          });
        return;
      }
      if (active.isContentEditable || active.closest("input, textarea, select, [role=textbox]"))
        return;

      const inList = library.current?.contains(active);
      const inReader = reader.current?.contains(active);
      const row = active.closest<HTMLAnchorElement>("[data-article-id]");
      const entry =
        row?.closest<HTMLLIElement>("li") ?? active.closest<HTMLLIElement>(".library-entry");
      if ((key === "[" || key === "]") && !event.shiftKey) {
        if (!singleKeyShortcuts) return;
        const sidebar = key === "[" ? "contents" : "highlights";
        const toggle = reader.current?.querySelector<HTMLButtonElement>(
          `[data-sidebar-toggle="${sidebar}"]`,
        );
        if (toggle && !reader.current?.querySelector(".highlight-trash")) {
          event.preventDefault();
          if (!event.repeat) toggle.click();
        }
        return;
      }
      if (window.getSelection()?.isCollapsed === false) return;

      const forward = key === "ArrowDown" || (singleKeyShortcuts && key === "j");
      const backward = key === "ArrowUp" || (singleKeyShortcuts && key === "k");
      if ((forward || backward) && !articleId && library.current) {
        const rows = Array.from(
          library.current.querySelectorAll<HTMLAnchorElement>("[data-article-id]"),
        );
        const current = row ? rows.indexOf(row) : -1;
        const index =
          current < 0
            ? forward
              ? 0
              : rows.length - 1
            : Math.max(0, Math.min(rows.length - 1, current + (forward ? 1 : -1)));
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
        row.click();
        return;
      }
      if (!singleKeyShortcuts) return;

      if (key === "/") {
        event.preventDefault();
        openSearch();
      } else if (key === "." && (inList || inReader)) {
        const trigger = inReader
          ? reader.current?.querySelector<HTMLButtonElement>(".reader-tools [data-action-article]")
          : entry?.querySelector<HTMLButtonElement>("[data-action-article]");
        if (!trigger) return;
        event.preventDefault();
        trigger.focus({ preventScroll: true });
        trigger.click();
      } else if (key === "i" && (inList || inReader)) {
        const trigger = inReader
          ? reader.current?.querySelector<HTMLButtonElement>(".reader-tools [data-action-article]")
          : entry?.querySelector<HTMLButtonElement>("[data-action-article]");
        const id = inReader
          ? articleId
          : (row?.dataset.articleId ??
            entry?.querySelector<HTMLAnchorElement>("[data-article-id]")?.dataset.articleId);
        if (!trigger || !id) return;
        event.preventDefault();
        openDetails({ id, title: trigger.dataset.articleTitle ?? "Untitled" }, trigger);
      } else if (key === "?") {
        event.preventDefault();
        returnFocus.current = active;
        setHelpOpen(true);
      } else if ((key === "e" || key === "#") && !pending.current) {
        const scope = inReader ? reader.current : inList ? entry : null;
        const target = scope?.querySelector<HTMLElement>("[data-action-article]");
        const id = target?.dataset.actionArticle;
        if (!target || !id) return;
        event.preventDefault();
        setShortcutError("");
        if (key === "#")
          confirmDelete({ id, title: target.dataset.articleTitle ?? "Untitled" }, active);
        else {
          const membership = inReader
            ? archived
            : searchOpen
              ? (search.items.find((item) => item.id === id)?.archived ?? archived)
              : archived;
          void articleActions(membership)
            .moveArticle(id)
            .catch((err) => setShortcutError(errorMessage(err)));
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
    <div className="workspace">
      <Sidebar
        onAddClick={openAddDialog}
        archived={archived}
        searching={searchOpen}
        onSearch={openSearch}
        onCollection={closeSearch}
        onSettingsClick={() => openSettings()}
        hidden={Boolean(articleId)}
      />
      <main
        ref={library}
        className="library-pane"
        aria-labelledby="collection-title"
        hidden={Boolean(articleId)}
      >
        <header className="collection-header">
          <h1 id="collection-title" tabIndex={-1}>
            {searchOpen ? "Search" : collection}
          </h1>
          {searchOpen && (
            <input
              ref={searchInput}
              aria-label="Search saved articles"
              type="search"
              placeholder="Search articles…"
              className="mt-4 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm"
              value={search.query}
              onChange={(event) => search.setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  library.current?.querySelector<HTMLAnchorElement>("[data-article-id]")?.focus();
                }
              }}
            />
          )}
        </header>
        <div className="library-scroll" tabIndex={-1}>
          <div className="library-list">
            {searchOpen ? (
              <>
                {search.error ? (
                  <div className="space-y-2 p-3">
                    <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                      {search.error}
                    </p>
                    <button className="toolbar-button" onClick={() => search.refresh()}>
                      Retry
                    </button>
                  </div>
                ) : search.items.length ? (
                  <ul
                    className="library-items"
                    aria-label="Search results"
                    aria-busy={search.loading}
                  >
                    {search.items.map((item) => (
                      <LibraryItem
                        key={item.id}
                        item={item}
                        actions={articleActions(item.archived)}
                        showArchive
                      />
                    ))}
                  </ul>
                ) : (
                  <p role="status" className="px-3 py-4 text-sm text-muted">
                    {search.loading
                      ? "Searching…"
                      : search.term
                        ? "No matching articles."
                        : "Search by title, site, or article text."}
                  </p>
                )}
              </>
            ) : !articles ? (
              <p className="text-sm text-muted">Loading…</p>
            ) : listError ? (
              <div className="space-y-2">
                <p className="text-sm text-red-600 dark:text-red-400">{listError}</p>
                <button
                  onClick={() => void load(archived)}
                  className="rounded-md bg-accent-soft px-3 py-2 text-sm font-medium transition-colors hover:bg-foreground/10"
                >
                  Retry
                </button>
              </div>
            ) : articles.length > 0 ? (
              <ul className="library-items">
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
      </main>
      {articleId && (
        <main ref={reader} className="reader-pane" aria-label="Reader">
          <Outlet
            context={{
              actions,
              articleUpdate,
              controls: (
                <>
                  <button
                    className="toolbar-button size-9"
                    aria-label={`Back to ${collection}`}
                    title={`Back to ${collection}`}
                    onClick={() => void navigate(home)}
                  >
                    <Icon name="chevronLeft" />
                  </button>
                </>
              ),
            }}
          />
        </main>
      )}

      {shortcutError && (
        <p className="highlight-feedback" role="alert">
          {shortcutError}
        </p>
      )}
      {helpOpen && <KeyboardHelp onClose={() => setHelpOpen(false)} />}
      {settingsSection && (
        <SettingsDialog
          section={settingsSection}
          onSectionChange={changeSettingsSection}
          onClose={() => setSettingsSection(null)}
          onShowShortcuts={() => setHelpOpen(true)}
        />
      )}
      {deleteTarget && (
        <DeleteArticleDialog
          title={deleteTarget.title}
          busy={busy}
          error={deleteError}
          onCancel={() => {
            returnFocus.current = deleteTarget.trigger;
            setDeleteTarget(undefined);
          }}
          onDelete={() => void deleteArticle()}
        />
      )}
      {addOpen && (
        <AddArticleDialog
          onClose={() => setAddOpen(false)}
          onSaved={() => {
            void load(currentView.current.archived);
            search.refresh();
          }}
        />
      )}
      {detailsTarget && (
        <ArticleDetailsDialog
          articleId={detailsTarget.id}
          onClose={closeDetails}
          onUpdated={articleUpdated}
        />
      )}
    </div>
  );
}

function EmptyLibrary({ onAddClick }: { onAddClick: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border px-8 py-20 text-center">
      <h2 className="text-xl font-semibold">Nothing here yet</h2>
      <p className="mt-2 max-w-sm text-sm text-muted">
        Save your first article and it will show up here, ready to read whenever you are.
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
