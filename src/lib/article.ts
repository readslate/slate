export interface ArticleListItem {
  id: string;
  title: string;
  description: string;
  url: string;
  createdAt: string;
  readingTime: number;
}

export interface ArticleDTO extends Omit<ArticleListItem, "readingTime"> {
  publisher: string;
  authors: string[];
  publishedAt: string | null;
  status: string;
  canonicalUrl: string;
  tags: string[];
  modifiedAt: string | null;
  contentHtml: string;
  document: ArticleDocument | null;
  wordCount: number;
  readingTimeSeconds: number;
  language: string;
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
