import { useLayoutEffect, type RefObject } from "react";
import { useSingleKeyShortcuts } from "./shortcut-preferences";

export function useParagraphNavigation(
  scrollRef: RefObject<HTMLDivElement | null>,
  articleLoaded: boolean,
) {
  const singleKeyShortcuts = useSingleKeyShortcuts();

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || !articleLoaded) return;
    const viewport = element;
    const toolbar = viewport.closest(".reader-pane")?.querySelector(".reader-toolbar-shell");

    const paragraphs = [
      ...viewport.querySelectorAll<HTMLParagraphElement>(".reader-content p"),
    ].filter((paragraph) => paragraph.textContent?.trim());
    if (!paragraphs.length) return;
    let current = -1;
    let keyboardScrollTop: number | undefined;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    function readingBounds() {
      const { top, bottom, height } = viewport.getBoundingClientRect();
      const margin = Math.min(72, height * 0.12);
      const toolbarBottom = toolbar?.getBoundingClientRect().bottom ?? top;
      return { top: Math.max(top, toolbarBottom) + margin, bottom: bottom - margin };
    }

    function select(index: number) {
      if (index === current) return;
      paragraphs[current]?.removeAttribute("data-reader-current");
      paragraphs[index].setAttribute("data-reader-current", "");
      current = index;
    }

    function syncToViewport() {
      if (keyboardScrollTop !== undefined) {
        if (Math.abs(keyboardScrollTop - viewport.scrollTop) < 1) keyboardScrollTop = undefined;
        return;
      }
      const { top, bottom } = readingBounds();
      const startsInBounds = (paragraph: HTMLElement) => {
        const start = paragraph.getBoundingClientRect().top;
        return start >= top && start < bottom;
      };
      if (current >= 0 && startsInBounds(paragraphs[current])) return;
      let index = paragraphs.findIndex(startsInBounds);
      if (index < 0)
        index = paragraphs.findIndex((paragraph) => {
          const rect = paragraph.getBoundingClientRect();
          return rect.bottom > top && rect.top < bottom;
        });
      if (index >= 0 || current < 0) select(Math.max(0, index));
    }

    function interruptScroll() {
      if (keyboardScrollTop === undefined) return;
      keyboardScrollTop = undefined;
      viewport.scrollTo({ top: viewport.scrollTop, behavior: "instant" });
    }

    function onKeyDown(event: KeyboardEvent) {
      if (
        event.key === " " ||
        event.key === "PageDown" ||
        event.key === "PageUp" ||
        event.key === "Home" ||
        event.key === "End"
      )
        interruptScroll();
      if (
        event.target !== viewport ||
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        document.querySelector(":popover-open") ||
        document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]') ||
        window.getSelection()?.isCollapsed === false
      )
        return;
      const forward = event.key === "ArrowDown" || (singleKeyShortcuts && event.key === "j");
      const backward = event.key === "ArrowUp" || (singleKeyShortcuts && event.key === "k");
      if (!forward && !backward) return;

      event.preventDefault();
      select(Math.max(0, Math.min(paragraphs.length - 1, current + (forward ? 1 : -1))));
      const paragraph = paragraphs[current].getBoundingClientRect();
      const bounds = readingBounds();
      const pendingOffset = (keyboardScrollTop ?? viewport.scrollTop) - viewport.scrollTop;
      const pastBottom = paragraph.bottom - pendingOffset > bounds.bottom;
      const alignTop =
        paragraph.top - pendingOffset < bounds.top ||
        paragraph.height > bounds.bottom - bounds.top ||
        (forward && pastBottom);
      if (!alignTop && !pastBottom) return;

      const offset = alignTop ? paragraph.top - bounds.top : paragraph.bottom - bounds.bottom;
      const maxScroll = viewport.scrollHeight - viewport.clientHeight;
      const target = Math.round(Math.max(0, Math.min(maxScroll, viewport.scrollTop + offset)));
      if (
        target === keyboardScrollTop ||
        (keyboardScrollTop === undefined && target === viewport.scrollTop)
      )
        return;
      const behavior = forward && pastBottom && !reducedMotion.matches ? "smooth" : "instant";
      viewport.scrollTo({ top: target, behavior });
      keyboardScrollTop = behavior === "smooth" ? target : viewport.scrollTop;
    }

    for (const paragraph of paragraphs) paragraph.removeAttribute("data-reader-current");
    syncToViewport();
    viewport.addEventListener("scroll", syncToViewport, { passive: true });
    viewport.addEventListener("keydown", onKeyDown);
    viewport.addEventListener("wheel", interruptScroll, { passive: true });
    viewport.addEventListener("pointerdown", interruptScroll);
    return () => {
      paragraphs[current]?.removeAttribute("data-reader-current");
      viewport.removeEventListener("scroll", syncToViewport);
      viewport.removeEventListener("keydown", onKeyDown);
      viewport.removeEventListener("wheel", interruptScroll);
      viewport.removeEventListener("pointerdown", interruptScroll);
    };
  }, [scrollRef, articleLoaded, singleKeyShortcuts]);
}
