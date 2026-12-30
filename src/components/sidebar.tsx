import { Link } from "react-router-dom";
import { useSingleKeyShortcuts } from "@/lib/shortcut-preferences";
import { useTheme } from "@/lib/theme";
import { Icon } from "./icons";

export function Sidebar({
  onAddClick,
  archived,
  searching,
  onSearch,
  onCollection,
  onSettingsClick,
  hidden,
}: {
  onAddClick: () => void;
  archived: boolean;
  searching: boolean;
  onSearch: () => void;
  onCollection: () => void;
  onSettingsClick: () => void;
  hidden: boolean;
}) {
  const { dark, toggleTheme } = useTheme();
  const singleKeyShortcuts = useSingleKeyShortcuts();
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
        title={singleKeyShortcuts ? "Search articles (/)" : "Search articles"}
        aria-label="Search articles"
        aria-keyshortcuts={singleKeyShortcuts ? "/" : undefined}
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
      <div className="rail-footer">
        <button
          type="button"
          className="rail-button theme-toggle"
          title={`${themeLabel} (Alt+Shift+D)`}
          aria-label={themeLabel}
          aria-keyshortcuts="Alt+Shift+D"
          onClick={toggleTheme}
        >
          <Icon name="contrast" />
          <span>{themeLabel}</span>
        </button>
        <button
          type="button"
          className="rail-button"
          title="Settings (Ctrl+,)"
          aria-label="Settings"
          aria-keyshortcuts="Control+,"
          onClick={onSettingsClick}
        >
          <Icon name="settings" />
          <span>Settings</span>
        </button>
      </div>
    </nav>
  );
}
