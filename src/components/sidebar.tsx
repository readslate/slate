import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";

// useTheme toggles the .dark class on <html>, which the declared color
// variables in style.css respond to. Persists the choice; defaults to the
// system preference.
function useTheme(): [boolean, () => void] {
  const [dark, setDark] = useState<boolean>(() => {
    const saved = localStorage.getItem("theme");
    if (saved) return saved === "dark";
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("theme", dark ? "dark" : "light");
  }, [dark]);

  return [dark, () => setDark((d) => !d)];
}

interface SidebarProps {
  onAddClick: () => void;
}

export function Sidebar({ onAddClick }: SidebarProps) {
  const [dark, toggleTheme] = useTheme();
  return (
    <aside className="flex shrink-0 items-center gap-2 border-b border-border bg-surface px-3 py-3 sm:h-full sm:w-60 sm:flex-col sm:items-stretch sm:gap-6 sm:border-r sm:border-b-0 sm:px-4 sm:py-6">
      <div className="px-2 font-serif text-xl">slate</div>

      <button
        onClick={onAddClick}
        className="flex items-center gap-2 rounded-md bg-accent-soft px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-foreground/10"
      >
        <span aria-hidden className="text-base leading-none">
          +
        </span>
        Add article
      </button>

      <nav className="hidden flex-col gap-1 sm:flex">
        <NavLink
          to="/"
          className={({ isActive }) =>
            `rounded-md px-3 py-2 text-sm transition-colors ${
              isActive
                ? "bg-foreground/5 font-medium text-foreground"
                : "text-muted hover:text-foreground"
            }`
          }
        >
          Library
        </NavLink>
      </nav>

      <button
        onClick={toggleTheme}
        className="ml-auto rounded-md sm:mt-auto sm:ml-0 px-3 py-2 text-left text-sm text-muted transition-colors hover:text-foreground"
      >
        {dark ? "Light mode" : "Dark mode"}
      </button>
    </aside>
  );
}
