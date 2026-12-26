import { useEffect, useId, useRef } from "react";
import { defaults, families, widths, type Typography } from "@/lib/typography";

export function Appearance({
  value,
  change,
}: {
  value: Typography;
  change: (value: Typography) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  function position() {
    const anchor = trigger.current?.getBoundingClientRect();
    const popup = panel.current;
    if (!anchor || !popup?.matches(":popover-open")) return;
    popup.style.right =
      Math.max(
        8,
        Math.min(window.innerWidth - popup.offsetWidth - 8, window.innerWidth - anchor.right),
      ) + "px";
    popup.style.top = anchor.bottom + 6 + "px";
    popup.style.maxHeight = Math.max(0, window.innerHeight - anchor.bottom - 14) + "px";
  }

  useEffect(() => {
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, []);

  function update(patch: Partial<Typography>) {
    change({ ...value, ...patch });
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="toolbar-button appearance-trigger"
        title="Appearance"
        aria-label="Appearance"
        aria-haspopup="dialog"
        popoverTarget={id}
      >
        Aa
      </button>
      {/* Escape closes the dialog and restores focus to its trigger. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        id={id}
        ref={panel}
        popover="auto"
        role="dialog"
        aria-label="Appearance"
        className="appearance"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          panel.current?.hidePopover();
          trigger.current?.focus({ preventScroll: true });
        }}
        onToggle={(event) => {
          if (event.newState === "open") {
            position();
            panel.current?.querySelector("select")?.focus({ preventScroll: true });
          }
        }}
      >
        <header>
          <strong>Appearance</strong>
          <button onClick={() => change(defaults)}>Reset</button>
        </header>
        <label>
          Article font
          <select value={value.font} onChange={(e) => update({ font: e.target.value })}>
            {Object.entries(families).map(([group, names]) => (
              <optgroup key={group} label={group}>
                {names.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label>
          Code font
          <select value={value.code} onChange={(e) => update({ code: e.target.value })}>
            {[defaults.code, ...families.Mono].map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>Font size</legend>
          <div className="size-controls">
            <button
              aria-label="Decrease font size"
              disabled={value.size <= 14}
              onClick={() => update({ size: value.size - 1 })}
            >
              A−
            </button>
            <output aria-live="polite">{value.size} px</output>
            <button
              aria-label="Increase font size"
              disabled={value.size >= 32}
              onClick={() => update({ size: value.size + 1 })}
            >
              A+
            </button>
          </div>
        </fieldset>
        <label>
          <span>
            Line height <output>{value.leading.toFixed(1)}</output>
          </span>
          <input
            type="range"
            aria-label="Line height"
            min="1.3"
            max="2"
            step="0.1"
            value={value.leading}
            onChange={(e) => update({ leading: e.target.valueAsNumber })}
          />
        </label>
        <fieldset>
          <legend>Reading width</legend>
          <div className="appearance-options">
            {(Object.keys(widths) as Typography["width"][]).map((width) => (
              <button
                key={width}
                aria-pressed={value.width === width}
                onClick={() => update({ width })}
              >
                {width}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>Alignment</legend>
          <div className="appearance-options">
            {(["Left", "Justified"] as const).map((alignment) => (
              <button
                key={alignment}
                aria-pressed={value.alignment === alignment}
                onClick={() => update({ alignment })}
              >
                {alignment}
              </button>
            ))}
          </div>
        </fieldset>
      </div>
    </>
  );
}
