import { textStream } from "./highlights";

export interface Passage {
  startOffset: number;
  endOffset: number;
  range: Range;
}

function childTextLength(node: Node) {
  return (node.textContent ?? "").length;
}

export function offsetAtPoint(root: Node, container: Node, offset: number): number {
  let total = 0;
  let found = false;
  function visit(node: Node): boolean {
    if (found) return true;
    if (node === container) {
      if (node.nodeType === Node.TEXT_NODE) {
        total += Math.max(0, Math.min(offset, (node as Text).data.length));
      } else {
        const children = node.childNodes;
        for (let index = 0; index < Math.min(offset, children.length); index++) {
          total += childTextLength(children[index]);
        }
      }
      found = true;
      return true;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      total += (node as Text).data.length;
      return false;
    }
    for (const child of Array.from(node.childNodes)) {
      if (visit(child)) return true;
    }
    return false;
  }
  visit(root);
  return total;
}

export function paragraphHighlight(
  root: HTMLElement,
  block: HTMLElement,
): Pick<Passage, "startOffset" | "endOffset"> | null {
  if (!block.textContent?.trim()) return null;
  const range = document.createRange();
  range.selectNodeContents(block);
  const startOffset = offsetAtPoint(root, range.startContainer, range.startOffset);
  const endOffset = offsetAtPoint(root, range.endContainer, range.endOffset);
  return endOffset > startOffset ? { startOffset, endOffset } : null;
}

export function selectedPassage(root: HTMLElement): Passage | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer) || !selection.toString().trim()) return null;
  const ancestor = range.commonAncestorContainer;
  const element = ancestor instanceof Element ? ancestor : ancestor.parentElement;
  if (element?.closest("mark[data-highlight-id]")) return null;
  const fragment = range.cloneContents();
  for (const mark of fragment.querySelectorAll("mark[data-highlight-id]")) {
    if (mark.textContent) return null;
  }
  const startOffset = offsetAtPoint(root, range.startContainer, range.startOffset);
  const endOffset = offsetAtPoint(root, range.endContainer, range.endOffset);
  if (endOffset <= startOffset) return null;
  const exact = textStream(root).slice(startOffset, endOffset);
  if (!exact.trim()) return null;
  return { startOffset, endOffset, range: range.cloneRange() };
}
