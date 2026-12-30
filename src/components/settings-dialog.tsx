import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { setSingleKeyShortcuts, useSingleKeyShortcuts } from "@/lib/shortcut-preferences";
import { useTheme, type Theme } from "@/lib/theme";

export type SettingsSection = "appearance" | "keyboard" | "about";

const sections: { id: SettingsSection; label: string }[] = [
  { id: "appearance", label: "Appearance" },
  { id: "keyboard", label: "Keyboard" },
  { id: "about", label: "About" },
];

const themes: { value: Theme; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function SettingsDialog({
  section,
  onSectionChange,
  onClose,
  onShowShortcuts,
}: {
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  onClose: () => void;
  onShowShortcuts: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    modal.showModal();
    modal.querySelector<HTMLButtonElement>('.settings-nav button[aria-current="page"]')?.focus();
    return () => modal.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="settings-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="settings-header">
        <h2 id={titleId}>Settings</h2>
        <button type="button" className="toolbar-button" onClick={onClose}>
          Close
        </button>
      </header>
      <div className="settings-body">
        <nav className="settings-nav" aria-label="Settings sections">
          {sections.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={item.id === section ? "page" : undefined}
              onClick={() => onSectionChange(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="settings-content">
          {section === "appearance" ? (
            <AppearanceSettings />
          ) : section === "keyboard" ? (
            <KeyboardSettings onShowShortcuts={onShowShortcuts} />
          ) : (
            <AboutSettings />
          )}
        </div>
      </div>
    </dialog>
  );
}

function AppearanceSettings() {
  const { theme, setTheme } = useTheme();
  const groupName = useId();
  const titleId = useId();
  const descriptionId = useId();

  return (
    <section className="settings-section" aria-labelledby={titleId}>
      <h3 id={titleId} className="settings-section-title">
        Theme
      </h3>
      <p id={descriptionId} className="settings-note">
        Choose how Slate looks. System follows your device appearance.
      </p>
      <div
        className="settings-theme-options"
        role="radiogroup"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        {themes.map((option) => (
          <label key={option.value} className="settings-theme-option">
            <input
              type="radio"
              name={groupName}
              value={option.value}
              checked={theme === option.value}
              onChange={() => setTheme(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </section>
  );
}

function KeyboardSettings({ onShowShortcuts }: { onShowShortcuts: () => void }) {
  const singleKeyShortcuts = useSingleKeyShortcuts();
  const titleId = useId();
  const toggleId = useId();
  const descriptionId = useId();

  return (
    <section className="settings-section" aria-labelledby={titleId}>
      <h3 id={titleId} className="settings-section-title">
        Keyboard
      </h3>
      <div className="settings-option-row">
        <div>
          <label htmlFor={toggleId} className="settings-option-label">
            Single-key shortcuts
          </label>
          <p id={descriptionId} className="settings-note mt-1">
            Use keys like j, k, h, /, and ? without modifiers. Shortcuts with Ctrl, Alt, or F11 stay
            available.
          </p>
        </div>
        <input
          id={toggleId}
          type="checkbox"
          className="settings-checkbox"
          checked={singleKeyShortcuts}
          aria-describedby={descriptionId}
          onChange={(event) => setSingleKeyShortcuts(event.target.checked)}
        />
      </div>
      <div className="settings-option-row">
        <div>
          <h4 className="settings-option-label">Shortcut reference</h4>
          <p className="settings-note mt-1">See every available keyboard shortcut.</p>
        </div>
        <button
          type="button"
          className="toolbar-button settings-action"
          aria-haspopup="dialog"
          onClick={onShowShortcuts}
        >
          View shortcuts
        </button>
      </div>
    </section>
  );
}

function AboutSettings() {
  const titleId = useId();
  const [version, setVersion] = useState(() => (isTauri() ? "Version …" : "Development build"));

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    void getVersion().then(
      (value) => {
        if (!cancelled) setVersion(`Version ${value}`);
      },
      () => {
        if (!cancelled) setVersion("Version unavailable");
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="settings-section" aria-labelledby={titleId}>
      <div>
        <h3 id={titleId} className="settings-section-title">
          Slate
        </h3>
        <p className="settings-note mt-1">A local-first, distraction-free read-it-later app.</p>
        <p className="settings-version">{version}</p>
      </div>
      <ul className="settings-links">
        <li>
          <a href="https://github.com/readslate/slate" target="_blank" rel="noreferrer">
            Source code
          </a>
        </li>
        <li>
          <a href="https://github.com/readslate/slate/issues" target="_blank" rel="noreferrer">
            Report an issue
          </a>
        </li>
        <li>
          <a
            href="https://github.com/readslate/slate/blob/main/LICENSE"
            target="_blank"
            rel="noreferrer"
          >
            License
          </a>
        </li>
      </ul>
    </section>
  );
}
