import { invoke } from "@tauri-apps/api/core";
import type {
  ArticleDTO,
  ArticleListItem,
  ArticleMetadataInput,
  ArticleSearchResult,
  Highlight,
  ReadingProgress,
} from "./article";

export type { ArticleDTO, ArticleListItem } from "./article";

export function errorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

export const appApi = {
  listHighlights: (articleId: string) => invoke<Highlight[]>("list_highlights", { articleId }),
  createHighlight: (articleId: string, startOffset: number, endOffset: number, exact: string) =>
    invoke<Highlight>("create_highlight", { articleId, startOffset, endOffset, exact }),
  updateHighlightNote: (articleId: string, highlightId: string, note: string | null) =>
    invoke<string | null>("update_highlight_note", { articleId, highlightId, note }),
  deleteHighlight: (articleId: string, highlightId: string) =>
    invoke<void>("delete_highlight", { articleId, highlightId }),
  searchArticles: (query: string) => invoke<ArticleSearchResult[]>("search_articles", { query }),
  listArticles: (archived: boolean) => invoke<ArticleListItem[]>("list_articles", { archived }),
  setArticleArchived: (articleId: string, archived: boolean) =>
    invoke<void>("set_article_archived", { articleId, archived }),
  deleteArticle: (articleId: string) => invoke<void>("delete_article", { articleId }),
  saveArticle: (url: string) => invoke<ArticleDTO>("save_article", { url }),
  saveReadingProgress: (articleId: string, progress: ReadingProgress) =>
    invoke<void>("save_reading_progress", { articleId, progress }),
  getArticle: (id: string) => invoke<ArticleDTO>("get_article", { id }),
  updateArticleMetadata: (articleId: string, details: ArticleMetadataInput) =>
    invoke<ArticleDTO>("update_article_metadata", { articleId, details }),
  resetArticleMetadata: (articleId: string) =>
    invoke<ArticleDTO>("reset_article_metadata", { articleId }),
};
