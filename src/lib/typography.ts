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
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (!isRecord(saved)) return defaults;
    const widthNames = Object.keys(widths) as Typography["width"][];
    return {
      font: isOneOf(Object.values(families).flat(), saved.font) ? saved.font : defaults.font,
      code: isOneOf(families.Mono, saved.code) ? saved.code : defaults.code,
      size:
        typeof saved.size === "number" &&
        Number.isInteger(saved.size) &&
        saved.size >= 14 &&
        saved.size <= 32
          ? saved.size
          : defaults.size,
      leading:
        typeof saved.leading === "number" &&
        Number.isInteger(saved.leading * 10) &&
        saved.leading >= 1.3 &&
        saved.leading <= 2
          ? saved.leading
          : defaults.leading,
      width: isOneOf(widthNames, saved.width) ? saved.width : defaults.width,
      alignment: saved.alignment === "Justified" ? saved.alignment : defaults.alignment,
    };
  } catch {
    return defaults;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isOneOf<T extends string>(options: readonly T[], value: unknown): value is T {
  return options.some((option) => option === value);
}
