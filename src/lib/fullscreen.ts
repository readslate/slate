import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export async function changeFullscreen(toggle: boolean): Promise<boolean> {
  if (!isTauri()) return false;
  const window = getCurrentWindow();
  const fullscreen = await window.isFullscreen();
  if (fullscreen || toggle) await window.setFullscreen(!fullscreen);
  return fullscreen || toggle;
}
