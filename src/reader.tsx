import { useParagraphNavigation } from "@/lib/use-paragraph-navigation";
import { useListNavigation } from "@/lib/use-list-navigation";
import { Appearance } from "@/components/appearance";
import { families, readTypography, storageKey, widths, type Typography } from "@/lib/typography";
import { clampHighlightWidth, readHighlightWidth, saveHighlightWidth } from "@/lib/highlight-width";
import { loadReadingArticle, useReadingProgress } from "@/lib/reading-progress";
import { ArticleContent } from "@/components/article-content";
import { ArticleActions, type ArticleActionHandlers } from "@/components/article-actions";
import { HighlightReader } from "@/components/highlight-reader";
import { Icon } from "@/components/sidebar";
import { errorMessage, type ArticleDTO } from "@/lib/api";
import { articlePath, type DocumentBlock } from "@/lib/article";
import { formatDate, formatReadTime } from "@/lib/format";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Navigate, useOutletContext, useParams } from "react-router-dom";

// Reader view: loads a single article by id and renders its metadata plus the
// structured document, falling back to the legacy sanitized HTML.
export default function Reader() {
  const { id } = useParams<{ id: string }>();

  return id ? <ReaderPage key={id} articleId={id} /> : null;
}

type Sidebar = "contents" | "highlights";

function collectHeadings(blocks: DocumentBlock[]): { id: string; level: number; label: string }[] {
  return blocks.flatMap((block) => {
    const children = block.children ? collectHeadings(block.children) : [];
    if (block.type !== "heading") return children;
    const label = (
      block.inlines?.length
        ? block.inlines
            .map((inline) => (inline.type === "break" ? " " : (inline.text ?? "")))
            .join("")
        : (block.text ?? "")
    )
      .replace(/\s+/g, " ")
      .trim();
    return label ? [{ id: block.id, level: block.level ?? 2, label }, ...children] : children;
  });
}

function ReaderPage({ articleId }: { articleId: string }) {
  const [article, setArticle] = useState<ArticleDTO | null>(null);
  const [sidebars, setSidebars] = useState<Sidebar[]>([]);
  const scroll = useRef<HTMLDivElement>(null);
  const toolbarShell = useRef<HTMLDivElement>(null);
  const toolbarArticle = useRef<ArticleDTO | null>(null);
  const focusViewport = useRef(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadArticle() {
      try {
        setLoading(true);
        const result = await loadReadingArticle(articleId);
        if (!cancelled) {
          focusViewport.current = document.activeElement === scroll.current;
          setArticle(result);
        }
      } catch (err) {
        if (!cancelled) {
          setError(errorMessage(err));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadArticle();
    return () => {
      cancelled = true;
    };
  }, [articleId]);

  const { controls, actions } = useOutletContext<{
    controls: ReactNode;
    actions: ArticleActionHandlers;
  }>();
  const visibleArticle = article?.archived === actions.archived ? article : null;
  const headings = useMemo(
    () => collectHeadings(visibleArticle?.document?.blocks ?? []),
    [visibleArticle],
  );
  const shallowestLevel = Math.min(...headings.map((heading) => heading.level));
  const [type, setType] = useState(readTypography);
  const [highlightWidth, setHighlightWidth] = useState(readHighlightWidth);
  const { percent: progress, beforeReflow } = useReadingProgress(
    visibleArticle,
    scroll,
    type,
    `${sidebars.join()}:${highlightWidth}`,
  );
  useParagraphNavigation(scroll, Boolean(visibleArticle));
  const contentsOpen = sidebars.includes("contents");
  const contentsNavigation = useListNavigation(contentsOpen);
  const highlightsOpen = sidebars.includes("highlights");

  useEffect(() => {
    if (sidebars.length !== 2) return;
    const wide = window.matchMedia("(width >= 1200px)");
    function fitSidebars() {
      if (!wide.matches) {
        const sidebar = sidebars[1];
        const closingPanel = document.activeElement?.closest("[data-reader-sidebar]");
        if (closingPanel?.getAttribute("data-reader-sidebar") === sidebars[0]) {
          scroll.current?.focus({ preventScroll: true });
        }
        beforeReflow.current();
        setSidebars([sidebar]);
      }
    }
    fitSidebars();
    wide.addEventListener("change", fitSidebars);
    return () => wide.removeEventListener("change", fitSidebars);
  }, [sidebars, beforeReflow]);

  function closeSidebar(sidebar: Sidebar, restoreFocus = true) {
    if (window.matchMedia("(width >= 960px)").matches) beforeReflow.current();
    setSidebars(sidebars.filter((open) => open !== sidebar));
    if (restoreFocus) {
      scroll.current?.focus({ preventScroll: true });
    }
  }

  function toggleSidebar(sidebar: Sidebar) {
    if (sidebars.includes(sidebar)) {
      closeSidebar(sidebar);
      return;
    }
    if (window.matchMedia("(width >= 960px)").matches) beforeReflow.current();
    setSidebars(
      window.matchMedia("(width >= 1200px)").matches ? [...sidebars, sidebar] : [sidebar],
    );
  }

  function jumpToHeading(id: string) {
    const heading = scroll.current
      ?.querySelector(`[data-text-block="${CSS.escape(id)}"]`)
      ?.closest<HTMLElement>("h1,h2,h3,h4,h5,h6");
    if (!heading) return;
    if (window.matchMedia("(width < 960px)").matches) closeSidebar("contents", false);
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (focusViewport.current && scroll.current) {
      scroll.current.focus({ preventScroll: true });
      focusViewport.current = false;
    }
  }, [visibleArticle]);
  useLayoutEffect(() => {
    const viewport = scroll.current;
    const toolbar = toolbarShell.current;
    if (!viewport || !toolbar) return;

    let previousTop = Math.max(0, viewport.scrollTop);
    if (toolbarArticle.current !== visibleArticle || previousTop === 0) {
      toolbar.dataset.retracted = String(previousTop > 0);
    }
    toolbarArticle.current = visibleArticle;
    const onScroll = () => {
      const top = Math.max(0, viewport.scrollTop);
      if (top === previousTop) return;
      toolbar.dataset.retracted = String(top > 0 && top > previousTop);
      previousTop = top;
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => viewport.removeEventListener("scroll", onScroll);
  }, [visibleArticle, sidebars, type]);

  function changeTypography(next: Typography) {
    beforeReflow.current();
    setType(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
  }
  function changeHighlightWidth(next: number) {
    const width = clampHighlightWidth(next);
    if (width === highlightWidth) return;
    beforeReflow.current();
    saveHighlightWidth(width);
    setHighlightWidth(width);
  }
  const fallback = families.Serif.includes(type.font)
    ? "serif"
    : families.Mono.includes(type.font)
      ? "monospace"
      : "sans-serif";
  const style = {
    "--reading-font": `"${type.font}", ${fallback}`,
    "--reading-code":
      type.code === "System monospace" ? "var(--font-mono)" : `"${type.code}", monospace`,
    "--reading-size": `${type.size}px`,
    "--reading-leading": type.leading,
    "--reading-width": widths[type.width],
    "--reading-align": type.alignment === "Left" ? "left" : "justify",
    "--highlight-width": `${highlightWidth}px`,
  } as CSSProperties;

  if (article && article.archived !== actions.archived) {
    return <Navigate to={articlePath(articleId, article.archived)} replace />;
  }

  const toolbar = (
    <div className="reader-toolbar-shell" ref={toolbarShell}>
      <header className="reader-toolbar">
        <div className="reader-navigation">
          {controls}
          {article && headings.length > 0 && (
            <button
              className="toolbar-button size-8"
              aria-label="Contents"
              title="Contents ([)"
              aria-expanded={contentsOpen}
              aria-keyshortcuts="["
              data-sidebar-toggle="contents"
              onClick={() => toggleSidebar("contents")}
            >
              <Icon name="sidebarLeft" />
            </button>
          )}
        </div>
        {article && (
          <div className="reader-tools ml-auto flex items-center gap-1">
            <Appearance value={type} change={changeTypography} />
            <ArticleActions
              article={{ id: article.id, title: article.title || "Untitled" }}
              {...actions}
            />
            {article.document && (
              <button
                className="toolbar-button size-8"
                aria-label="Highlights"
                title="Highlights (])"
                aria-expanded={highlightsOpen}
                aria-keyshortcuts="]"
                data-sidebar-toggle="highlights"
                onClick={() => toggleSidebar("highlights")}
              >
                <Icon name="sidebarRight" />
              </button>
            )}
          </div>
        )}
      </header>
    </div>
  );
  const progressBar = article && (
    <div
      className="reader-progress"
      role="progressbar"
      aria-label="Reading progress"
      aria-valuenow={progress}
    >
      <div className="reader-progress-fill" style={{ transform: `scaleX(${progress / 100})` }} />
    </div>
  );

  return (
    <div className="reader-layout" style={style}>
      {progressBar}
      {article?.document ? (
        <HighlightReader
          scrollRef={scroll}
          articleId={articleId}
          document={article.document}
          panel={highlightsOpen}
          closePanel={() => closeSidebar("highlights")}
          highlightsLatest={sidebars[sidebars.length - 1] === "highlights"}
          toolbar={toolbar}
          width={highlightWidth}
          onWidthChange={changeHighlightWidth}
          contents={
            contentsOpen && (
              // The panel receives focus and arrow keys as part of list navigation.
              // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
              <aside
                ref={contentsNavigation.listRef}
                onKeyDown={contentsNavigation.onKeyDown}
                className="contents-panel"
                aria-label="Article contents"
                data-reader-sidebar="contents"
                data-latest={sidebars[sidebars.length - 1] === "contents"}
                tabIndex={-1}
              >
                <header className="highlight-heading">
                  <h2>Contents</h2>
                </header>
                <ol className="overflow-y-auto px-3 pb-3">
                  {headings.map((heading) => (
                    <li
                      key={heading.id}
                      style={{
                        paddingInlineStart: Math.max(0, heading.level - shallowestLevel) * 10,
                      }}
                    >
                      <button
                        data-list-item
                        className="contents-link"
                        onClick={() => jumpToHeading(heading.id)}
                      >
                        {heading.label}
                      </button>
                    </li>
                  ))}
                </ol>
              </aside>
            )
          }
          header={<ArticleHeader article={article} />}
        />
      ) : (
        <div className="reader-main">
          {toolbar}
          <div
            ref={scroll}
            className="reader-scroll"
            tabIndex={0}
            role="region"
            aria-label="Article"
          >
            {article ? (
              <article className="reader-page">
                <ArticleHeader article={article} />
                <p className="mt-4 font-sans text-sm text-muted" data-html-reader-note>
                  This article is shown in HTML view. You can select and copy text, but highlighting
                  is unavailable.
                </p>
                <ArticleContent html={article.contentHtml} />
              </article>
            ) : (
              <div className="reader-page text-sm text-muted">
                {loading ? "Loading article…" : (error ?? "Article not found.")}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ArticleHeader({ article }: { article: ArticleDTO }) {
  const authors = article.authors?.length ? article.authors.join(", ") : undefined;
  const publishedDate = formatDate(article.publishedAt);
  const savedDate = formatDate(article.createdAt);
  const date = publishedDate ?? (savedDate && `Saved ${savedDate}`);
  const readTime = formatReadTime(Math.ceil(article.readingTimeSeconds / 60));

  const meta = [authors, article.publisher || article.site, date, readTime]
    .filter(Boolean)
    .join(" · ");

  const original = article.canonicalUrl || article.url;

  return (
    <header className="pb-9">
      <h1 className="text-[1.8em] leading-tight font-semibold tracking-tight">
        {article.title || "Untitled"}
      </h1>
      {article.description && (
        <p className="mt-4 text-[1em] text-muted italic">{article.description}</p>
      )}
      {meta && <p className="mt-4 font-sans text-sm text-muted">{meta}</p>}
      {original && (
        <a
          href={original}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-block font-sans text-sm text-muted underline underline-offset-4 hover:text-foreground"
        >
          View original ↗
        </a>
      )}
    </header>
  );
}
