import { useEffect, useState, type Ref } from "react";
import { Link } from "react-router-dom";

const paths = {
  search: "M20 20l-4-4 M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0z",
  archive: "M4 4h16v4H4z M6 8v12h12V8 M10 12h4",
  trash: "M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5",
  library: "M4 4h3v16H4z M10 4h3v16h-3z M15 5l3-1 4 15-3 1z",
  add: "M12 5v14 M5 12h14",
  theme: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 3v18",
  close: "M6 6l12 12 M18 6L6 18",
  focus: "M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5",
  restore: "M9 4v5H4 M20 9h-5V4 M15 20v-5h5 M4 15h5v5",
};

export function Icon({ name }: { name: keyof typeof paths | "more" }) {
  if (name === "more") {
    return (
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
        <circle cx="5" cy="12" r="2" />
        <circle cx="12" cy="12" r="2" />
        <circle cx="19" cy="12" r="2" />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}

export function Sidebar({ onAddClick, archived, searching, onSearch, onCollection, themeButtonRef, hidden }: {
  onAddClick: () => void;
  archived: boolean;
  searching: boolean;
  onSearch: () => void;
  onCollection: () => void;
  themeButtonRef: Ref<HTMLButtonElement>;
  hidden: boolean;
}) {
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem("theme");
    return saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  });
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("theme", dark ? "dark" : "light");
  }, [dark]);
  const themeLabel = dark ? "Light mode" : "Dark mode";

  return (
    <nav className="app-rail" aria-label="App navigation" hidden={hidden}>
      <Link to="/" onClick={onCollection} aria-current={!searching && !archived ? "location" : undefined} className="rail-button" title="Library" aria-label="Library">
        <Icon name="library" />
        <span>Library</span>
      </Link>
      <Link to="/archive" onClick={onCollection} aria-current={!searching && archived ? "location" : undefined} className="rail-button" title="Archive" aria-label="Archive">
        <Icon name="archive" />
        <span>Archive</span>
      </Link>
      <button type="button" className="rail-button" title="Search articles (/)" aria-label="Search articles"
        aria-keyshortcuts="/" aria-pressed={searching} onClick={onSearch}>
        <Icon name="search" />
        <span>Search</span>
      </button>
      <button type="button" className="rail-button" title="Add article (Ctrl+K)" aria-label="Add article"
        aria-keyshortcuts="Control+K" onClick={onAddClick}>
        <Icon name="add" />
        <span>Add article</span>
      </button>
      <button ref={themeButtonRef} type="button" className="rail-button theme-toggle"
        title={`${themeLabel} (Alt+Shift+D)`} aria-label={themeLabel} aria-keyshortcuts="Alt+Shift+D"
        onClick={() => setDark(current => !current)}>
        <Icon name="theme" />
        <span>{themeLabel}</span>
      </button>
    </nav>
  );
}
