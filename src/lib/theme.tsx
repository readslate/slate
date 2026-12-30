import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

export type Theme = "system" | "light" | "dark";
type ResolvedTheme = Exclude<Theme, "system">;

const storageKey = "theme";
const darkQuery = "(prefers-color-scheme: dark)";

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(storageKey);
    return saved === "system" || saved === "light" || saved === "dark" ? saved : "system";
  } catch {
    return "system";
  }
}

function saveTheme(theme: Theme) {
  try {
    localStorage.setItem(storageKey, theme);
  } catch {
    // The preference still applies for this session if storage is unavailable.
  }
}

function systemPrefersDark() {
  return window.matchMedia(darkQuery).matches;
}

function subscribeToSystemTheme(onChange: () => void) {
  const query = window.matchMedia(darkQuery);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function resolveTheme(theme: Theme, prefersDark: boolean): ResolvedTheme {
  return theme === "system" ? (prefersDark ? "dark" : "light") : theme;
}

function applyTheme(theme: ResolvedTheme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
}

export function applyInitialTheme() {
  applyTheme(resolveTheme(readTheme(), systemPrefersDark()));
}

type ThemeContextValue = {
  theme: Theme;
  dark: boolean;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState(readTheme);
  const prefersDark = useSyncExternalStore(subscribeToSystemTheme, systemPrefersDark);
  const dark = resolveTheme(theme, prefersDark) === "dark";

  useLayoutEffect(() => {
    applyTheme(dark ? "dark" : "light");
  }, [dark]);

  const setTheme = useCallback((next: Theme) => {
    saveTheme(next);
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(dark ? "light" : "dark");
  }, [dark, setTheme]);

  const value = useMemo(
    () => ({ theme, dark, setTheme, toggleTheme }),
    [theme, dark, setTheme, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used within ThemeProvider");
  return value;
}
