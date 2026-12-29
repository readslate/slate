import { useListNavigation } from "@/lib/use-list-navigation";

export interface ContentsHeading {
  id: string;
  level: number;
  label: string;
}

export function collectHeadings(root: ParentNode): ContentsHeading[] {
  const headings = [...root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")];
  const collected: ContentsHeading[] = [];
  headings.forEach((heading, index) => {
    const label = (heading.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!label) return;
    let id = heading.dataset.textBlock;
    if (!id) {
      id = `heading-${index + 1}`;
      heading.dataset.textBlock = id;
    }
    heading.tabIndex = -1;
    collected.push({
      id,
      level: Number(heading.tagName.slice(1)),
      label,
    });
  });
  return collected;
}

export function ReaderContents({
  headings,
  latest,
  onJump,
}: {
  headings: ContentsHeading[];
  latest: boolean;
  onJump: (id: string) => void;
}) {
  const navigation = useListNavigation(true);
  const shallowestLevel = Math.min(...headings.map((heading) => heading.level));

  return (
    // The panel receives focus and arrow keys as part of list navigation.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <aside
      ref={navigation.listRef}
      onKeyDown={navigation.onKeyDown}
      className="contents-panel"
      aria-label="Article contents"
      data-reader-sidebar="contents"
      data-latest={latest}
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
            <button data-list-item className="contents-link" onClick={() => onJump(heading.id)}>
              {heading.label}
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}
