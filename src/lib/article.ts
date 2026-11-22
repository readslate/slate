export interface ArticleListItem {
  id: string;
  title: string;
  description: string;
  publisher: string;
  authors: string[];
  publishedAt: string | null;
  readingTime: number;
  status: string;
}

export interface ArticleDTO extends Omit<ArticleListItem, "readingTime"> {
  url: string;
  canonicalUrl: string;
  tags: string[];
  modifiedAt: string | null;
  contentHtml: string;
  document: ArticleDocument | null;
  wordCount: number;
  readingTimeSeconds: number;
  language: string;
  createdAt: string;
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
