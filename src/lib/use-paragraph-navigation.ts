import { useLayoutEffect, type RefObject } from "react";

export function useParagraphNavigation(scrollRef: RefObject<HTMLDivElement | null>, articleLoaded: boolean) {
  useLayoutEffect(() => {
    const viewport = scrollRef.current;
    if (!viewport || !articleLoaded) return;

    const paragraphs = [...viewport.querySelectorAll<HTMLParagraphElement>(".reader-content p")]
      .filter(paragraph => paragraph.textContent?.trim());
    if (!paragraphs.length) return;
    let current = -1;

    function select(index: number) {
      if (index === current) return;
      paragraphs[current]?.removeAttribute("data-reader-current");
      paragraphs[index].setAttribute("data-reader-current", "");
      current = index;
    }

    function syncToViewport() {
      const { top, bottom } = viewport!.getBoundingClientRect();
      const visible = (paragraph: HTMLElement) => {
        const rect = paragraph.getBoundingClientRect();
        return rect.bottom > top && rect.top < bottom;
      };
      if (current >= 0 && visible(paragraphs[current])) return;
      const index = paragraphs.findIndex(visible);
      if (index >= 0 || current < 0) select(Math.max(0, index));
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.target !== viewport || event.defaultPrevented || event.isComposing ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          document.querySelector(":popover-open") || document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]') ||
          window.getSelection()?.isCollapsed === false) return;
      const forward = event.key === "j" || event.key === "ArrowDown";
      if (!forward && event.key !== "k" && event.key !== "ArrowUp") return;

      event.preventDefault();
      select(Math.max(0, Math.min(paragraphs.length - 1, current + (forward ? 1 : -1))));
      paragraphs[current].scrollIntoView({ block: "nearest" });
    }

    for (const paragraph of paragraphs) paragraph.removeAttribute("data-reader-current");
    syncToViewport();
    viewport.addEventListener("scroll", syncToViewport, { passive: true });
    viewport.addEventListener("keydown", onKeyDown);
    return () => {
      paragraphs[current]?.removeAttribute("data-reader-current");
      viewport.removeEventListener("scroll", syncToViewport);
      viewport.removeEventListener("keydown", onKeyDown);
    };
  }, [scrollRef, articleLoaded]);
}
