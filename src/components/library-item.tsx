import { NavLink } from "react-router-dom";
import { articlePath, type ArticleListItem } from "@/lib/article";
import { formatReadTime, formatSavedAge } from "@/lib/format";
import { ArticleActions, type ArticleActionHandlers } from "./article-actions";

export function LibraryItem({
  item,
  actions,
  showArchive = false,
}: {
  item: ArticleListItem;
  actions: ArticleActionHandlers;
  showArchive?: boolean;
}) {
  const site = item.site;
  const readTime = formatReadTime(item.readingTime);
  const metadata = [
    site,
    readTime && `${readTime} read`,
    formatSavedAge(item.createdAt),
    showArchive && actions.archived && "Archived",
  ]
    .filter(Boolean)
    .join(" · ");
  const title = item.title || site || "Untitled";

  return (
    <li className="library-entry">
      <NavLink
        data-article-id={item.id}
        to={articlePath(item.id, actions.archived)}
        className="library-row"
      >
        <h2 className="line-clamp-2 pr-9 text-base leading-snug font-medium wrap-anywhere">
          {title}
        </h2>
        {metadata && (
          <p className="mt-1 text-xs leading-relaxed wrap-anywhere text-muted">{metadata}</p>
        )}
        {item.excerpt && (
          <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted">{item.excerpt}</p>
        )}
      </NavLink>
      <ArticleActions article={{ id: item.id, title }} {...actions} />
    </li>
  );
}
