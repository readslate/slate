import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

let decorationUpdate = Promise.resolve();
let originalDecorations: boolean | undefined;

export function setFocusDecorations(focused: boolean) {
  if (!isTauri()) return;
  decorationUpdate = decorationUpdate.then(async () => {
    const window = getCurrentWindow();
    if (focused) {
      originalDecorations ??= await window.isDecorated();
      if (originalDecorations) await window.setDecorations(false);
    } else if (originalDecorations !== undefined) {
      if (originalDecorations) await window.setDecorations(true);
      originalDecorations = undefined;
    }
  }).catch(error => console.warn("Could not update window decorations", error));
}

export async function changeFullscreen(toggle: boolean): Promise<boolean> {
  if (!isTauri()) return false;
  await decorationUpdate;
  const window = getCurrentWindow();
  const fullscreen = await window.isFullscreen();
  if (fullscreen || toggle) await window.setFullscreen(!fullscreen);
  return fullscreen || toggle;
}
