import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

let pending = Promise.resolve();
let original: boolean | undefined;

export function setWindowFocusMode(focused: boolean) {
  if (!isTauri()) return;

  pending = pending.then(async () => {
    const window = getCurrentWindow();
    if (focused) {
      original ??= await window.isDecorated();
      if (original) await window.setDecorations(false);
    } else if (original !== undefined) {
      if (original) await window.setDecorations(true);
      original = undefined;
    }
  }).catch(error => console.warn("Could not update window decorations", error));
}
