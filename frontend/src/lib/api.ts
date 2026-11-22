import { invoke } from "@tauri-apps/api/core";
import type { ArticleDTO, ArticleListItem } from "./article";

export type { ArticleDTO, ArticleListItem } from "./article";

export function errorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

export const appApi = {
  listArticles: () => invoke<ArticleListItem[]>("list_articles"),
  saveArticle: (url: string) => invoke<ArticleDTO>("save_article", { url }),
  getArticle: (id: string) => invoke<ArticleDTO>("get_article", { id }),
};
