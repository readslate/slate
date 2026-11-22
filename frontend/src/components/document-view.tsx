import type { ArticleDTO } from "@/lib/api";
import { Fragment, type ReactNode } from "react";

export type ArticleDocument = NonNullable<ArticleDTO["document"]>;
export type DocumentBlock = NonNullable<ArticleDocument["blocks"]>[number];
type DocumentInline = NonNullable<DocumentBlock["inlines"]>[number];

// DocumentView renders the application-owned article document. Every value is
// rendered as React text or a known element; no source HTML is injected.
export function DocumentView({ document }: { document: ArticleDocument }) {
  if (!document.blocks?.length) {
    return (
      <p className="text-sm text-muted">
        No content was extracted for this article.
      </p>
    );
  }

  return (
    <div className="reader-content">
      {document.blocks.map((block) => (
        <BlockView key={block.id} block={block} />
      ))}
    </div>
  );
}

function BlockView({ block }: { block: DocumentBlock }) {
  switch (block.type) {
    case "paragraph":
      return <p>{renderInlines(block.inlines)}</p>;

    case "heading":
      return (
        <Heading level={block.level}>{renderInlines(block.inlines)}</Heading>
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
          {renderInlines(block.inlines)}
          {renderBlocks(block.children)}
        </li>
      );

    case "code":
      return (
        <pre>
          <code
            className={
              block.language ? `language-${block.language}` : undefined
            }
          >
            {block.text}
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
      const content = renderInlines(block.inlines);
      const spans = {
        colSpan: block.colSpan ?? 1,
        rowSpan: block.rowSpan ?? 1,
      };
      return block.header ? (
        <th {...spans}>{content}</th>
      ) : (
        <td {...spans}>{content}</td>
      );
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
  return <Tag>{children}</Tag>;
}

function ImageView({ block }: { block: DocumentBlock }) {
  if (!block.src) {
    return null;
  }
  const caption = block.text
    ? (renderInlines(block.inlines) ?? block.text)
    : null;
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

function renderInlines(inlines: DocumentBlock["inlines"]): ReactNode {
  if (!inlines?.length) {
    return null;
  }
  return inlines.map((inline, index) => renderInline(inline, index));
}

function renderInline(inline: DocumentInline, key: number): ReactNode {
  switch (inline.type) {
    case "text":
      return (
        <Fragment key={key}>
          {applyMarks(inline.text ?? "", inline.marks)}
        </Fragment>
      );

    case "link": {
      const content = applyMarks(inline.text ?? "", inline.marks);
      if (!inline.href) {
        return <Fragment key={key}>{content}</Fragment>;
      }
      return (
        <a key={key} href={inline.href}>
          {content}
        </a>
      );
    }

    case "break":
      return <br key={key} />;

    default:
      return <Fragment key={key}>{inline.text}</Fragment>;
  }
}

function applyMarks(text: string, marks?: string[] | null): ReactNode {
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
