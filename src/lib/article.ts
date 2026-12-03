export interface ArticleListItem {
  id: string;
  title: string;
  excerpt: string;
  site: string;
  url: string;
  createdAt: string;
  readingTime: number;
}

export interface ArticleSearchResult extends ArticleListItem {
  archived: boolean;
}

export interface ReadingProgress {
  blockId: string | null;
  blockFraction: number;
  fraction: number;
}

export interface ArticleDTO extends Omit<ArticleListItem, "readingTime" | "excerpt"> {
  description: string;
  archived: boolean;
  publisher: string;
  authors: string[];
  publishedAt: string | null;
  status: string;
  canonicalUrl: string;
  tags: string[];
  modifiedAt: string | null;
  contentHtml: string;
  document: ArticleDocument | null;
  progress: ReadingProgress | null;
  wordCount: number;
  readingTimeSeconds: number;
  language: string;
}

export function articlePath(id: string, archived: boolean) {
  return `${archived ? "/archive" : ""}/read/${encodeURIComponent(id)}`;
}

export interface ArticleDocument {
  version: number;
  blocks: DocumentBlock[];
}

export interface DocumentBlock {
  id: string;
  type: string;
  level?: number;
  ordered?: boolean;
  inlines?: DocumentInline[];
  text?: string;
  language?: string;
  src?: string;
  alt?: string;
  header?: boolean;
  colSpan?: number;
  rowSpan?: number;
  children?: DocumentBlock[];
}

export interface DocumentInline {
  type: string;
  text?: string;
  href?: string;
  marks?: string[];
}

export interface Endpoint {
  blockId: string;
  offset: number;
}

export interface HighlightSpan {
  blockId: string;
  start: number;
  end: number;
}

export interface Highlight {
  id: string;
  start: Endpoint;
  end: Endpoint;
  selectedText: string;
  spans: HighlightSpan[];
}
