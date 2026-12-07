import { Appearance } from "@/components/appearance";
import { families, readTypography, storageKey, widths, type Typography } from "@/lib/typography";
import { loadReadingArticle, useReadingProgress } from "@/lib/reading-progress";
import { ArticleContent } from "@/components/article-content";
import { ArticleActions, type ArticleActionHandlers } from "@/components/article-actions";
import { HighlightReader } from "@/components/highlight-reader";
import { errorMessage, type ArticleDTO } from "@/lib/api";
import { articlePath } from "@/lib/article";
import { formatDate, formatReadTime } from "@/lib/format";
import { useEffect, useLayoutEffect, useState, useRef, type CSSProperties, type ReactNode } from "react";
import { Navigate, useOutletContext, useParams } from "react-router-dom";

// Reader view: loads a single article by id and renders its metadata plus the
// structured document, falling back to the legacy sanitized HTML.
export default function Reader() {
  const { id } = useParams<{ id: string }>();

  return id ? <ReaderPage key={id} articleId={id} /> : null;
}

function ReaderPage({ articleId }: { articleId: string }) {
  const [article, setArticle] = useState<ArticleDTO | null>(null);
  const [panel, setPanel] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const focusViewport = useRef(true);
  const toggle = useRef<HTMLButtonElement>(null);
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

    loadArticle();
    return () => {
      cancelled = true;
    };
  }, [articleId]);

  const { controls, actions, focused } = useOutletContext<{
    controls: ReactNode; actions: ArticleActionHandlers; focused: boolean;
  }>();
  function changePanel(open: boolean) {
    if (window.matchMedia("(width >= 960px)").matches) beforeReflow.current();
    setPanel(open);
  }
  function closePanel() {
    changePanel(false);
    toggle.current?.focus();
  }

  const visibleArticle = article?.archived === actions.archived ? article : null;
  const [type, setType] = useState(readTypography);
  const { percent: progress, beforeReflow } = useReadingProgress(visibleArticle, scroll, type, panel);
  useLayoutEffect(() => {
    if (focusViewport.current && scroll.current) {
      scroll.current.focus({ preventScroll: true });
      focusViewport.current = false;
    }
  }, [visibleArticle]);
  function changeTypography(next: Typography) {
    beforeReflow.current();
    setType(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
  }
  const fallback = families.Serif.includes(type.font) ? "serif" : families.Mono.includes(type.font) ? "monospace" : "sans-serif";
  const style = {
    "--reading-font": `"${type.font}", ${fallback}`,
    "--reading-code": type.code === "System monospace" ? "var(--font-mono)" : `"${type.code}", monospace`,
    "--reading-size": `${type.size}px`, "--reading-leading": type.leading,
    "--reading-width": widths[type.width], "--reading-align": type.alignment === "Left" ? "left" : "justify",
  } as CSSProperties;

  if (article && article.archived !== actions.archived) {
    return <Navigate to={articlePath(articleId, article.archived)} replace />;
  }

  return (
    <div className="contents" style={style}>
      <header className="reader-toolbar" data-autohide={focused}>
        <div className="reader-navigation">{controls}</div>
        {article && !focused && (
          <div className="reader-tools ml-auto flex items-center gap-1">
            {article.document && (
              <button ref={toggle} className="toolbar-button" aria-expanded={panel}
                onClick={() => changePanel(!panel)}>Highlights</button>
            )}
            <Appearance value={type} change={changeTypography} />
            <ArticleActions article={{ id: article.id, title: article.title || "Untitled" }} {...actions} />
          </div>
        )}
      </header>
      {article && (
        <div className="reader-progress" role="progressbar" aria-label="Reading progress" aria-valuenow={progress}>
          <div className="reader-progress-fill" style={{ transform: `scaleX(${progress / 100})` }} />
        </div>
      )}
      {article?.document ? (
        <HighlightReader scrollRef={scroll} articleId={articleId} document={article.document} panel={panel} closePanel={closePanel}
          header={<ArticleHeader article={article} />} />
      ) : (
        <div ref={scroll} className="reader-scroll" tabIndex={0} role="region" aria-label="Article">
          {article ? (
            <article className="reader-page">
              <ArticleHeader article={article} />
              <p className="mt-4 font-sans text-sm text-muted" data-html-reader-note>
                This article is shown in HTML view. You can select and copy text, but highlighting is unavailable.
              </p>
              <ArticleContent html={article.contentHtml} />
            </article>
          ) : (
            <div className="reader-page text-sm text-muted">
              {loading ? "Loading article…" : error ?? "Article not found."}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ArticleHeader({ article }: { article: ArticleDTO }) {
  const authors = article.authors?.length
    ? article.authors.join(", ")
    : undefined;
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
      <h1 className="text-[1.8em] font-semibold leading-tight tracking-tight">
        {article.title || "Untitled"}
      </h1>
      {article.description && (
        <p className="mt-4 text-[1em] italic text-muted">
          {article.description}
        </p>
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
