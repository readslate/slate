import { NavLink } from "react-router-dom";
import { articlePath, type ArticleListItem } from "@/lib/article";
import { formatReadTime, formatSavedAge } from "@/lib/format";
import { ArticleActions, type ArticleActionHandlers } from "./article-actions";

function siteName(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

export function LibraryItem({ item, actions, showArchive = false }: { item: ArticleListItem; actions: ArticleActionHandlers; showArchive?: boolean }) {
  const site = siteName(item.url);
  const readTime = formatReadTime(item.readingTime);
  const metadata = [site, readTime && `${readTime} read`, formatSavedAge(item.createdAt), showArchive && actions.archived && "Archived"]
    .filter(Boolean)
    .join(" · ");
  const title = item.title || site || "Untitled";

  return (
    <li className="library-entry">
      <NavLink
        data-article-id={item.id}
        to={articlePath(item.id, actions.archived)}
        className="library-row block rounded-md px-3 py-4 hover:bg-surface"
      >
        <h2 className="wrap-anywhere line-clamp-2 pr-9 text-base font-medium leading-snug">
          {title}
        </h2>
        {metadata && <p className="mt-1 wrap-anywhere text-xs leading-relaxed text-muted">{metadata}</p>}
        {item.description && (
          <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted">
            {item.description}
          </p>
        )}
      </NavLink>
      <ArticleActions article={{ id: item.id, title }} {...actions} />
    </li>
  );
}
