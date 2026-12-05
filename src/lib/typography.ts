export const families = {
  Serif: ["Source Serif 4", "Literata", "Newsreader"],
  "Sans-serif": ["Inter", "Geist Sans", "Source Sans 3"],
  Mono: ["JetBrains Mono", "Fira Code"],
};

export const widths = { Narrow: "54ch", Medium: "68ch", Wide: "82ch" };

export const defaults = {
  font: "Literata",
  code: "System monospace",
  size: 20,
  leading: 1.6,
  width: "Medium" as keyof typeof widths,
  alignment: "Left" as "Left" | "Justified",
};

export type Typography = typeof defaults;

export const storageKey = "readerTypography";

export function readTypography(): Typography {
  try {
    const p = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (!p || typeof p !== "object") return defaults;
    return {
      font: Object.values(families).flat().includes(p.font)
        ? p.font
        : defaults.font,
      code: families.Mono.includes(p.code) ? p.code : defaults.code,
      size:
        Number.isInteger(p.size) && p.size >= 14 && p.size <= 32
          ? p.size
          : defaults.size,
      leading:
        typeof p.leading === "number" &&
        Number.isInteger(p.leading * 10) &&
        p.leading >= 1.3 &&
        p.leading <= 2
          ? p.leading
          : defaults.leading,
      width: Object.keys(widths).includes(p.width) ? p.width : defaults.width,
      alignment: p.alignment === "Justified" ? p.alignment : defaults.alignment,
    };
  } catch {
    return defaults;
  }
}
