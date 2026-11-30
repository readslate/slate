import { invoke } from "@tauri-apps/api/core";
import type { ArticleDTO, ArticleListItem, Endpoint, Highlight } from "./article";

export type { ArticleDTO, ArticleListItem } from "./article";

export function errorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

export const appApi = {
  listHighlights: (articleId: string) => invoke<Highlight[]>("list_highlights", { articleId }),
  createHighlight: (articleId: string, start: Endpoint, end: Endpoint) =>
    invoke<Highlight>("create_highlight", { articleId, start, end }),
  deleteHighlight: (articleId: string, highlightId: string) =>
    invoke<void>("delete_highlight", { articleId, highlightId }),
  listArticles: () => invoke<ArticleListItem[]>("list_articles"),
  saveArticle: (url: string) => invoke<ArticleDTO>("save_article", { url }),
  getArticle: (id: string) => invoke<ArticleDTO>("get_article", { id }),
};
