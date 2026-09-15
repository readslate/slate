import { Link } from "react-router-dom";
import { Separator } from "@/components/separator";
import { formatDate, formatReadTime } from "@/lib/format";

// Mirrors ArticleListItem from the Go side (see lib/api.ts). Most metadata
// fields are optional — a personal blog often has no author, publisher or
// date — so every piece renders conditionally.
export interface LibraryItemData {
  id: string;
  title: string;
  description: string;
  publisher: string;
  authors: string[] | null;
  publishedAt: string | null;
  readingTime: number;
  status: string;
}

interface LibraryItemProps {
  item: LibraryItemData;
}

export function LibraryItem({ item }: LibraryItemProps) {
  const author = item.authors?.[0];
  const moreAuthors =
    item.authors && item.authors.length > 1 ? ` +${item.authors.length - 1}` : "";
  const date = formatDate(item.publishedAt);
  const readTime = formatReadTime(item.readingTime);

  return (
    <>
      <Link
        to={`/read/${item.id}`}
        className="flex items-start gap-4 rounded-lg p-4 transition-colors hover:bg-foreground/3"
      >
        <div className="min-w-0 flex-1">
          <h3 className="font-serif text-lg font-semibold leading-snug">
            {item.title}
          </h3>
          {item.description && (
            <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted">
              {item.description}
            </p>
          )}
        </div>

        {/* Meta */}
        {(author || item.publisher || date || readTime) && (
          <div className="shrink-0 space-y-0.5 text-right text-xs leading-relaxed text-muted">
            {author && (
              <p className="font-medium text-foreground/80">
                {author}
                {moreAuthors}
              </p>
            )}
            {item.publisher && <p>{item.publisher}</p>}
            {date && <p>{date}</p>}
            {readTime && <p>{readTime} read</p>}
          </div>
        )}
      </Link>
      <Separator />
    </>
  );
}
