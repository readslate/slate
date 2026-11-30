import { NavLink } from "react-router-dom";
import type { ArticleListItem } from "@/lib/article";
import { formatReadTime, formatSavedAge } from "@/lib/format";

function siteName(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

export function LibraryItem({ item }: { item: ArticleListItem }) {
  const site = siteName(item.url);
  const readTime = formatReadTime(item.readingTime);
  const metadata = [site, readTime && `${readTime} read`, formatSavedAge(item.createdAt)]
    .filter(Boolean)
    .join(" · ");

  return (
    <li>
      <NavLink
        data-article-id={item.id}
        to={`/read/${item.id}`}
        className="library-row block rounded-md px-3 py-4 hover:bg-surface"
      >
        <h2 className="wrap-anywhere line-clamp-2 text-base font-medium leading-snug">
          {item.title || site || "Untitled"}
        </h2>
        {metadata && <p className="mt-1 wrap-anywhere text-xs leading-relaxed text-muted">{metadata}</p>}
        {item.description && (
          <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted">
            {item.description}
          </p>
        )}
      </NavLink>
    </li>
  );
}
