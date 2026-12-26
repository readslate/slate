export const highlightWidthBounds = { min: 316, max: 542, default: 360 };

const storageKey = "readerHighlightsWidth";

export function clampHighlightWidth(value: number) {
  return Math.max(highlightWidthBounds.min, Math.min(highlightWidthBounds.max, Math.round(value)));
}

export function readHighlightWidth() {
  try {
    const saved = Number(localStorage.getItem(storageKey));
    return Number.isFinite(saved) && saved > 0
      ? clampHighlightWidth(saved)
      : highlightWidthBounds.default;
  } catch {
    return highlightWidthBounds.default;
  }
}

export function saveHighlightWidth(value: number) {
  localStorage.setItem(storageKey, String(clampHighlightWidth(value)));
}
