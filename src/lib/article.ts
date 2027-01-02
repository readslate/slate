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
  progress: ReadingProgress | null;
  wordCount: number;
  readingTimeSeconds: number;
  language: string;
  hasMetadataEdits: boolean;
  highlightCount: number;
}

export interface ArticleMetadataInput {
  title: string;
  author: string;
  siteName: string;
  publishedAt: string;
}

export function articlePath(id: string, archived: boolean) {
  return `${archived ? "/archive" : ""}/read/${encodeURIComponent(id)}`;
}

export interface Highlight {
  id: string;
  startOffset: number;
  endOffset: number;
  exact: string;
  prefix: string;
  suffix: string;
  selectedText: string;
  note: string | null;
  resolved: boolean;
}
