import type { ArticleDocument, DocumentBlock, Highlight } from "@/lib/article";
import { createContext, Fragment, useContext, useMemo, type ReactNode } from "react";

interface TextMark {
  id: string;
  start: number;
  end: number;
}

const Marks = createContext(new Map<string, TextMark[]>());

// DocumentView renders the application-owned article document. Every value is
// rendered as React text or a known element; no source HTML is injected.
export function DocumentView({
  document,
  highlights,
}: {
  document: ArticleDocument;
  highlights: Highlight[];
}) {
  const marks = useMemo(() => {
    const byBlock = new Map<string, TextMark[]>();
    for (const { id, spans } of highlights) {
      for (const span of spans) {
        const entries = byBlock.get(span.blockId) ?? [];
        entries.push({ id, start: span.start, end: span.end });
        byBlock.set(span.blockId, entries);
      }
    }
    for (const entries of byBlock.values()) entries.sort((a, b) => a.start - b.start);
    return byBlock;
  }, [highlights]);
  if (!document.blocks?.length) {
    return <p className="text-sm text-muted">No content was extracted for this article.</p>;
  }

  return (
    <Marks.Provider value={marks}>
      <div className="reader-content">
        {document.blocks.map((block) => (
          <BlockView key={block.id} block={block} />
        ))}
      </div>
    </Marks.Provider>
  );
}

function BlockView({ block }: { block: DocumentBlock }) {
  switch (block.type) {
    case "paragraph":
      return (
        <p>
          <BlockText block={block} />
        </p>
      );

    case "heading":
      return (
        <Heading level={block.level}>
          <BlockText block={block} />
        </Heading>
      );

    case "quote":
      return <blockquote>{renderBlocks(block.children)}</blockquote>;

    case "list": {
      const items = renderBlocks(block.children);
      return block.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
    }

    case "list_item":
      return (
        <li>
          <BlockText block={block} />
          {renderBlocks(block.children)}
        </li>
      );

    case "code":
      return (
        <pre>
          <code className={block.language ? `language-${block.language}` : undefined}>
            <BlockText block={block} />
          </code>
        </pre>
      );

    case "image":
      return <ImageView block={block} />;

    case "divider":
      return <hr />;

    case "table":
      return (
        <table>
          <tbody>{renderBlocks(block.children)}</tbody>
        </table>
      );

    case "table_row":
      return <tr>{renderBlocks(block.children)}</tr>;

    case "table_cell": {
      const content = <BlockText block={block} />;
      const spans = {
        colSpan: block.colSpan ?? 1,
        rowSpan: block.rowSpan ?? 1,
      };
      return block.header ? <th {...spans}>{content}</th> : <td {...spans}>{content}</td>;
    }

    default:
      // Backend validation rejects unknown types. If one still arrives, keep
      // its text or children readable rather than blanking the article.
      if (block.text) {
        return <p>{block.text}</p>;
      }
      return <>{renderBlocks(block.children)}</>;
  }
}

function Heading({ level, children }: { level?: number; children: ReactNode }) {
  const safeLevel = Math.min(6, Math.max(1, level ?? 2));
  const Tag = `h${safeLevel}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
  return <Tag tabIndex={-1}>{children}</Tag>;
}

function ImageView({ block }: { block: DocumentBlock }) {
  if (!block.src) {
    return null;
  }
  const caption = block.text ? <BlockText block={block} /> : null;
  return (
    <figure>
      <img src={block.src} alt={block.alt ?? ""} loading="lazy" />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

function renderBlocks(blocks: DocumentBlock["children"]): ReactNode {
  if (!blocks?.length) {
    return null;
  }
  return blocks.map((block) => <BlockView key={block.id} block={block} />);
}

function markedText(text: string, offset: number, marks: TextMark[]): ReactNode {
  if (!marks.length) return text;
  const pieces: ReactNode[] = [];
  let cursor = 0;
  for (const mark of marks) {
    const start = Math.max(0, mark.start - offset);
    const end = Math.min(text.length, mark.end - offset);
    if (start >= end) continue;
    pieces.push(text.slice(cursor, start));
    pieces.push(
      <mark key={mark.id} tabIndex={-1} data-highlight-id={mark.id}>
        {text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  }
  pieces.push(text.slice(cursor));
  return pieces;
}

function BlockText({ block }: { block: DocumentBlock }) {
  const marks = useContext(Marks).get(block.id) ?? [];
  let offset = 0;
  const content = block.inlines?.length
    ? block.inlines.map((inline, key) => {
        if (inline.type === "break") {
          offset++;
          return <br key={key} />;
        }
        const text = inline.text ?? "";
        const content = applyMarks(markedText(text, offset, marks), inline.marks);
        offset += text.length;
        return inline.type === "link" && inline.href ? (
          <a key={key} href={inline.href}>
            {content}
          </a>
        ) : (
          <Fragment key={key}>{content}</Fragment>
        );
      })
    : markedText(block.text ?? "", 0, marks);
  return <span data-text-block={block.id}>{content}</span>;
}

function applyMarks(text: ReactNode, marks?: string[] | null): ReactNode {
  let content: ReactNode = text;
  if (marks?.includes("code")) {
    content = <code>{content}</code>;
  }
  if (marks?.includes("italic")) {
    content = <em>{content}</em>;
  }
  if (marks?.includes("bold")) {
    content = <strong>{content}</strong>;
  }
  return content;
}
