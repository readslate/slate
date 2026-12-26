import type { ArticleDTO } from "@/lib/api";
import { formatDate, formatReadTime } from "@/lib/format";

export function ArticleHeader({ article }: { article: ArticleDTO }) {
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
