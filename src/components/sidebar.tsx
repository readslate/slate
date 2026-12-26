import { useEffect, useState, type Ref } from "react";
import { Link } from "react-router-dom";
import { Icon } from "./icons";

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
        <Icon name="plus" />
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
        <Icon name="contrast" />
        <span>{themeLabel}</span>
      </button>
    </nav>
  );
}
