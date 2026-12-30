import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Typography } from "./typography";
import { appApi } from "./api";
import type { ArticleDTO, ReadingProgress } from "./article";

const writes = new Map<string, Promise<void>>();

export async function loadReadingArticle(id: string) {
  await writes.get(id);
  return appApi.getArticle(id);
}

function save(id: string, position: ReadingProgress) {
  const write = (writes.get(id) ?? Promise.resolve())
    .then(() => appApi.saveReadingProgress(id, position))
    .catch((error) => {
      console.error("Save reading progress:", error);
    });
  writes.set(id, write);
  void write.then(() => {
    if (writes.get(id) === write) writes.delete(id);
  });
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));

export function useReadingProgress(
  article: ArticleDTO | null,
  scrollRef: RefObject<HTMLDivElement | null>,
  typography: Typography,
  sidebarLayout: string,
) {
  const [percent, setPercent] = useState(0);
  const articleRef = useRef(article);
  articleRef.current = article;
  const articleId = article?.id ?? null;

  const beforeReflow = useRef<() => void>(() => {});
  const afterReflow = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const article = articleRef.current;
    const scroller = scrollRef.current;
    const content = scroller?.querySelector("article");
    if (!article || !scroller || !content) return;
    const scroll = scroller;
    const page = content;
    const { id, progress } = article;

    const limit = () =>
      Math.max(
        0,
        page.getBoundingClientRect().bottom -
          scroll.getBoundingClientRect().top +
          scroll.scrollTop -
          scroll.clientHeight,
      );
    const paint = () => {
      const end = limit();
      setPercent(end ? clamp(scroll.scrollTop / end) * 100 : 100);
    };
    let timer: number | undefined;
    let dirty = false;
    let observedTop = scroll.scrollTop;
    let cancelled = false;
    let userScrolled = false;

    function capture(): ReadingProgress {
      const end = limit();
      const fraction = end ? clamp(scroll.scrollTop / end) : 0;
      if (!end || fraction === 1) return { blockId: null, blockFraction: 0, fraction };
      const viewportTop = scroll.getBoundingClientRect().top;
      const blocks = page.querySelectorAll<HTMLElement>("[data-text-block]");
      for (const block of blocks) {
        const rect = block.getBoundingClientRect();
        if (rect.height && rect.top <= viewportTop && rect.bottom > viewportTop) {
          return {
            blockId: block.dataset.textBlock ?? null,
            blockFraction: clamp((viewportTop - rect.top) / rect.height),
            fraction,
          };
        }
      }
      return { blockId: null, blockFraction: 0, fraction };
    }

    function flush() {
      window.clearTimeout(timer);
      timer = undefined;
      if (!dirty && scroll.scrollTop === observedTop) return;
      observedTop = scroll.scrollTop;
      save(id, capture());
      dirty = false;
    }

    function onScroll() {
      paint();
      if (scroll.scrollTop === observedTop) return;
      observedTop = scroll.scrollTop;
      revision++;
      userScrolled = true;
      dirty = true;
      timer ??= window.setTimeout(flush, 750);
    }

    function restorePosition({ blockId, blockFraction, fraction }: ReadingProgress) {
      const block = blockId && page.querySelector(`[data-text-block="${CSS.escape(blockId)}"]`);
      const rect = block ? block.getBoundingClientRect() : null;
      const end = limit();
      const position = rect?.height
        ? scroll.scrollTop +
          rect.top -
          scroll.getBoundingClientRect().top +
          rect.height * blockFraction
        : end * fraction;
      scroll.scrollTop = Math.min(position, end);
      observedTop = scroll.scrollTop;
      paint();
    }

    let revision = 0;
    beforeReflow.current = () => {
      const anchor = capture();
      const current = ++revision;
      userScrolled = true;
      afterReflow.current = () => {
        restorePosition(anchor);
        if (document.fonts.status !== "loaded") {
          const top = observedTop;
          void document.fonts.ready.then(() => {
            if (!cancelled && revision === current && scroll.scrollTop === top)
              restorePosition(anchor);
          });
        }
      };
    };
    function restore() {
      if (!cancelled && !userScrolled && progress) restorePosition(progress);
    }
    paint();
    restore();
    if (document.fonts.status !== "loaded") void document.fonts.ready.then(restore);
    const observer = new ResizeObserver(paint);
    observer.observe(scroll);
    observer.observe(page);
    scroll.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", flush);
    return () => {
      cancelled = true;
      beforeReflow.current = afterReflow.current = () => {};
      scroll.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", flush);
      observer.disconnect();
      flush();
    };
  }, [articleId, scrollRef]);

  useLayoutEffect(() => {
    const restore = afterReflow.current;
    afterReflow.current = () => {};
    restore();
  }, [typography, sidebarLayout]);

  return { percent, beforeReflow };
}
