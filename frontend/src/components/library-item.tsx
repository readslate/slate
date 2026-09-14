interface LibraryItemProps {
  title: string;
  description: string;
  tags: string[];
  author: string;
  source: string;
  date: string;
  readTime: string;
  selected?: boolean;
  onSelect?: () => void;
}

export function LibraryItem({
  title,
  description,
  tags,
  author,
  source,
  date,
  readTime,
  selected = false,
  onSelect,
}: LibraryItemProps) {
  return (
    <div
      onClick={onSelect}
      className="flex items-start gap-4 p-4 rounded-lg hover:bg-foreground/3 transition-colors cursor-pointer"
    >
      <div className="flex-1 min-w-0">
        <h3 className="text-lg font-semibold leading-snug font-serif text-gray-900">
          {title}
        </h3>
        <p className="mt-1 text-sm text-muted line-clamp-2 leading-relaxed">
          {description}
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <Tag key="tag" tag={tag} />
          ))}
        </div>
      </div>

      {/* Meta */}
      <div className="shrink-0 text-right text-xs text-muted leading-relaxed space-y-0.5">
        <p className="font-medium">{author}</p>
        <p>{source}</p>
        <p>{date}</p>
        <p>{readTime} read</p>
      </div>
    </div>
  );
}

function Tag({ tag }: { tag: string }) {
  return (
    <div className="text-xs font-normal bg-foreground/10 px-2 py-0.5 rounded-full">
      {tag}
    </div>
  );
}
