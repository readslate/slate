import { useLayoutEffect, useRef, type KeyboardEvent } from "react";

function navigationItems(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-list-item]:not(:disabled)"));
}

function focusItem(item: HTMLElement) {
  item.focus({ preventScroll: true });
  item.scrollIntoView({ block: "nearest" });
}

export function useListNavigation(open: boolean, loading = false) {
  const listRef = useRef<HTMLElement>(null);
  const fallbackRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const awaitingItems = useRef(false);

  useLayoutEffect(() => {
    const opening = open && !wasOpen.current;
    wasOpen.current = open;
    const list = listRef.current;
    const fallback = fallbackRef.current;
    if (!open || !list) return;
    if (opening) {
      const first = navigationItems(list)[0];
      awaitingItems.current = !first && loading;
      if (first) focusItem(first);
      else fallback?.focus({ preventScroll: true });
    } else if (awaitingItems.current && !loading) {
      awaitingItems.current = false;
      const first = navigationItems(list)[0];
      if (first && document.activeElement === fallback) focusItem(first);
    }
  }, [open, loading]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const forward = event.key === "j" || event.key === "ArrowDown";
    if (!forward && event.key !== "k" && event.key !== "ArrowUp") return;
    if (!(event.target instanceof HTMLElement) || event.target.isContentEditable ||
        event.target.closest("input, textarea, select, [role=textbox]")) return;

    const items = navigationItems(event.currentTarget);
    if (!items.length) return;
    const current = items.findIndex(item => item.contains(document.activeElement));
    const index = current === -1
      ? (forward ? 0 : items.length - 1)
      : Math.max(0, Math.min(items.length - 1, current + (forward ? 1 : -1)));
    event.preventDefault();
    focusItem(items[index]);
  }

  return { listRef, fallbackRef, onKeyDown };
}
