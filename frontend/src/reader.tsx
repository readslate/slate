import { ArticleContent } from "@/components/article-content";
import { DocumentView } from "@/components/document-view";
import { appApi, errorMessage, type ArticleDTO } from "@/lib/api";
import { formatDate, formatReadTime } from "@/lib/format";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";

// Reader view: loads a single article by id and renders its metadata plus the
// structured document, falling back to the legacy sanitized HTML.
export default function Reader() {
  const { id } = useParams<{ id: string }>();

  if (!id) {
    return (
      <main className="mx-auto max-w-prose px-6 py-16">
        <BackLink />
        <p className="mt-8 text-sm text-muted">No article specified.</p>
      </main>
    );
  }

  return <ReaderPage articleId={id} />;
}

function ReaderPage({ articleId }: { articleId: string }) {
  const [article, setArticle] = useState<ArticleDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadArticle() {
      try {
        setLoading(true);
        const result = await appApi.getArticle(articleId);
        if (!cancelled) {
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

  if (loading) {
    return (
      <main className="mx-auto max-w-prose px-6 py-16">
        <p className="text-sm text-muted">Loading article…</p>
      </main>
    );
  }

  if (error || !article) {
    return (
      <main className="mx-auto max-w-prose px-6 py-16">
        <BackLink />
        <p className="mt-8 text-sm text-muted">
          {error ?? "Article not found."}
        </p>
      </main>
    );
  }

  return <ArticleView article={article} />;
}

function ArticleView({ article }: { article: ArticleDTO }) {
  const authors = article.authors?.length
    ? article.authors.join(", ")
    : undefined;
  // Prefer the original publish date; fall back to when we saved it.
  const date = formatDate(article.publishedAt) ?? formatDate(article.createdAt);
  const readTime = formatReadTime(Math.ceil(article.readingTimeSeconds / 60));

  const meta = [authors, article.publisher || undefined, date, readTime]
    .filter(Boolean)
    .join(" · ");

  const original = article.canonicalUrl || article.url;

  return (
    <main className="mx-auto max-w-3xl px-6 py-12 sm:py-16 overflow-auto">
      <BackLink />

      <header className="mt-8 border-b border-border pb-8">
        <h1 className="font-serif text-4xl font-semibold leading-tight tracking-tight">
          {article.title || "Untitled"}
        </h1>
        {article.description && (
          <p className="mt-4 font-serif text-lg italic text-muted">
            {article.description}
          </p>
        )}
        {meta && <p className="mt-4 text-sm text-muted">{meta}</p>}
        {original && (
          <a
            href={original}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-block text-sm text-muted underline underline-offset-4 hover:text-foreground"
          >
            View original ↗
          </a>
        )}
      </header>

      {article.document ? (
        <DocumentView document={article.document} />
      ) : (
        <ArticleContent html={article.contentHtml} />
      )}
    </main>
  );
}

function BackLink() {
  return (
    <Link
      to="/"
      className="text-sm text-muted hover:text-foreground"
      aria-label="Back to library"
    >
      ← Library
    </Link>
  );
}
