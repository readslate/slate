import { App, type ArticleDTO, type ArticleListItem } from "../../bindings/slate";

export type { ArticleDTO, ArticleListItem };

// Wails rejects failed calls with an Error (RuntimeError) or, in older
// versions, the Go error string.
export function errorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

export const appApi = {
  async listArticles(): Promise<ArticleListItem[]> {
    return (await App.ListArticles()) ?? [];
  },

  async saveArticle(url: string): Promise<ArticleDTO> {
    const article = await App.SaveArticle(url);
    if (!article) throw new Error("Article was not returned.");
    return article;
  },

  async getArticle(id: string): Promise<ArticleDTO> {
    const article = await App.GetArticle(id);
    if (!article) throw new Error("Article was not found.");
    return article;
  },
};
