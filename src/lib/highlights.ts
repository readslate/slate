import type { Highlight } from "./article";

export function textStream(root: Node): string {
  let text = "";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) text += (walker.currentNode as Text).data;
  return text;
}

function unwrapHighlights(root: HTMLElement) {
  const marks = Array.from(root.querySelectorAll<HTMLElement>("mark[data-highlight-id]"));
  for (const mark of marks) mark.replaceWith(...Array.from(mark.childNodes));
  root.normalize();
}

// Paint resolved highlights by splitting the article's text nodes around each
// range. Stored highlight text is never injected as HTML.
export function paintHighlights(root: HTMLElement, highlights: Highlight[]) {
  unwrapHighlights(root);
  const resolved = highlights
    .filter((highlight) => highlight.resolved && highlight.endOffset > highlight.startOffset)
    .sort((a, b) => a.startOffset - b.startOffset);
  if (!resolved.length) return;

  const nodes: { node: Text; start: number; end: number }[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let offset = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const start = offset;
    offset += node.data.length;
    nodes.push({ node, start, end: offset });
  }

  for (const { node, start, end } of nodes) {
    const overlapping = resolved.filter(
      (highlight) => highlight.startOffset < end && highlight.endOffset > start,
    );
    if (!overlapping.length) continue;
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    let painted = 0;
    for (const highlight of overlapping) {
      const from = Math.max(0, highlight.startOffset - start);
      const to = Math.min(node.data.length, highlight.endOffset - start);
      const localStart = Math.max(from, painted);
      if (localStart >= to) continue;
      if (localStart > cursor) fragment.append(node.data.slice(cursor, localStart));
      const mark = document.createElement("mark");
      mark.dataset.highlightId = highlight.id;
      mark.tabIndex = -1;
      mark.textContent = node.data.slice(localStart, to);
      fragment.append(mark);
      cursor = to;
      painted = to;
    }
    if (painted === 0) continue;
    if (cursor < node.data.length) fragment.append(node.data.slice(cursor));
    node.parentNode?.replaceChild(fragment, node);
  }
}
