import { useEffect, useState, type Ref } from "react";
import { Link } from "react-router-dom";

const paths = {
  search: "M20 20l-4-4 M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0z",
  archive: "M4 4h16v4H4z M6 8v12h12V8 M10 12h4",
  trash: "M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5",
  library: "M4 4h3v16H4z M10 4h3v16h-3z M15 5l3-1 4 15-3 1z",
  add: "M12 5v14 M5 12h14",
  theme: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 3v18",
  chevronLeft: "M15 6l-6 6 6 6",
};

export function Icon({
  name,
}: {
  name: keyof typeof paths | "more" | "sidebarLeft" | "sidebarRight";
}) {
  if (name === "sidebarLeft" || name === "sidebarRight") {
    return (
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none">
        <g transform={name === "sidebarRight" ? "translate(20 0) scale(-1 1)" : undefined}>
          <path
            opacity="0.2"
            d="M1 6C1 3.79086 2.79086 2 5 2H10V18H5C2.79086 18 1 16.2091 1 14V6Z"
            fill="currentColor"
          />
          <path
            d="M8.51669 6.5C8.51669 6.77614 8.29283 7 8.01669 7H4.5C4.22386 7 4 6.77614 4 6.5C4 6.22386 4.22386 6 4.5 6H8.01669C8.29283 6 8.51669 6.22386 8.51669 6.5Z"
            fill="currentColor"
          />
          <path
            d="M8.51669 8.5C8.51669 8.77614 8.29283 9 8.01669 9H4.5C4.22386 9 4 8.77614 4 8.5C4 8.22386 4.22386 8 4.5 8H8.01669C8.29283 8 8.51669 8.22386 8.51669 8.5Z"
            fill="currentColor"
          />
          <path
            d="M8.01669 11C8.29283 11 8.51669 10.7761 8.51669 10.5C8.51669 10.2239 8.29283 10 8.01669 10H4.5C4.22386 10 4 10.2239 4 10.5C4 10.7761 4.22386 11 4.5 11H8.01669Z"
            fill="currentColor"
          />
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M19 5C19 3.34315 17.6569 2 16 2H4C2.34315 2 1 3.34315 1 5V15C1 16.6569 2.34315 18 4 18H16C17.6569 18 19 16.6569 19 15V5ZM16 3.5H4C3.17157 3.5 2.5 4.17157 2.5 5V15C2.5 15.8284 3.17157 16.5 4 16.5H16C16.8284 16.5 17.5 15.8284 17.5 15V5C17.5 4.17157 16.8284 3.5 16 3.5Z"
            fill="currentColor"
          />
        </g>
      </svg>
    );
  }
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
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function Sidebar({
  onAddClick,
  archived,
  searching,
  onSearch,
  onCollection,
  themeButtonRef,
  hidden,
}: {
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
      <Link
        to="/"
        onClick={onCollection}
        aria-current={!searching && !archived ? "location" : undefined}
        className="rail-button"
        title="Library"
        aria-label="Library"
      >
        <Icon name="library" />
        <span>Library</span>
      </Link>
      <Link
        to="/archive"
        onClick={onCollection}
        aria-current={!searching && archived ? "location" : undefined}
        className="rail-button"
        title="Archive"
        aria-label="Archive"
      >
        <Icon name="archive" />
        <span>Archive</span>
      </Link>
      <button
        type="button"
        className="rail-button"
        title="Search articles (/)"
        aria-label="Search articles"
        aria-keyshortcuts="/"
        aria-pressed={searching}
        onClick={onSearch}
      >
        <Icon name="search" />
        <span>Search</span>
      </button>
      <button
        type="button"
        className="rail-button"
        title="Add article (Ctrl+K)"
        aria-label="Add article"
        aria-keyshortcuts="Control+K"
        onClick={onAddClick}
      >
        <Icon name="add" />
        <span>Add article</span>
      </button>
      <button
        ref={themeButtonRef}
        type="button"
        className="rail-button theme-toggle"
        title={`${themeLabel} (Alt+Shift+D)`}
        aria-label={themeLabel}
        aria-keyshortcuts="Alt+Shift+D"
        onClick={() => setDark((current) => !current)}
      >
        <Icon name="theme" />
        <span>{themeLabel}</span>
      </button>
    </nav>
  );
}
