import { useEffect, useState } from "react";
import { appApi, errorMessage } from "./api";
import type { ArticleSearchResult } from "./article";

export function useArticleSearch(enabled: boolean) {
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState<{
    query: string;
    revision: number;
    items: ArticleSearchResult[];
    error?: string;
  }>();
  const term = enabled ? query.trim().replace(/\s+/g, " ") : "";

  useEffect(() => {
    if (!term) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void appApi.searchArticles(term).then(
        (items) => {
          if (current) setResponse({ query: term, revision, items });
        },
        (error: unknown) => {
          if (current)
            setResponse({ query: term, revision, items: [], error: errorMessage(error) });
        },
      );
    }, 150);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [term, revision]);

  const result = response?.query === term ? response : undefined;
  return {
    query,
    setQuery,
    term,
    items: result?.items ?? [],
    loading: Boolean(term && result?.revision !== revision),
    error: result?.revision === revision ? result.error : undefined,
    refresh: (removedId?: string) => {
      if (removedId) {
        setResponse(
          (current) =>
            current && { ...current, items: current.items.filter((item) => item.id !== removedId) },
        );
      }
      setRevision((value) => value + 1);
    },
  };
}
