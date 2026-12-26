import type { Endpoint } from "./article";

export interface Passage {
  start: Endpoint;
  end: Endpoint;
  range: Range;
}

function length(range: Range) {
  const fragment = range.cloneContents();
  return (fragment.textContent ?? "").length + fragment.querySelectorAll("br").length;
}

export function paragraphHighlight(block: HTMLElement): Pick<Passage, "start" | "end"> | null {
  const blockId = block.dataset.textBlock;
  if (!blockId || !block.textContent?.trim()) return null;
  const range = document.createRange();
  range.selectNodeContents(block);
  return { start: { blockId, offset: 0 }, end: { blockId, offset: length(range) } };
}

// Each element owns exactly one block's text, including explicit line breaks.
// List markers, nested lists, image alt text and layout whitespace are outside it.
export function selectedPassage(root: HTMLElement): Passage | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer) || !selection.toString().trim()) return null;
  const ancestor = range.commonAncestorContainer;
  const element = ancestor instanceof Element ? ancestor : ancestor.parentElement;
  if (element?.closest("mark[data-highlight-id]")) return null;
  for (const mark of range.cloneContents().querySelectorAll("mark[data-highlight-id]")) {
    if (mark.textContent) return null;
  }
  let start: Endpoint | undefined;
  let end: Endpoint | undefined;
  for (const block of root.querySelectorAll<HTMLElement>("[data-text-block]")) {
    if (!range.intersectsNode(block)) continue;
    const part = document.createRange();
    part.selectNodeContents(block);
    if (block.contains(range.startContainer))
      part.setStart(range.startContainer, range.startOffset);
    if (block.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
    const count = length(part);
    if (!count) continue;
    const prefix = document.createRange();
    prefix.selectNodeContents(block);
    prefix.setEnd(part.startContainer, part.startOffset);
    const offset = length(prefix);
    const blockId = block.dataset.textBlock!;
    start ??= { blockId, offset };
    end = { blockId, offset: offset + count };
  }
  return start && end ? { start, end, range: range.cloneRange() } : null;
}
