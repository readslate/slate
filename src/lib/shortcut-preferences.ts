import { useSyncExternalStore } from "react";

const storageKey = "singleKeyShortcuts";
const listeners = new Set<() => void>();

function readSingleKeyShortcuts() {
  try {
    return localStorage.getItem(storageKey) !== "false";
  } catch {
    return true;
  }
}

let enabled = readSingleKeyShortcuts();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSingleKeyShortcuts() {
  return useSyncExternalStore(subscribe, () => enabled);
}

export function setSingleKeyShortcuts(next: boolean) {
  if (next === enabled) return;
  enabled = next;
  try {
    localStorage.setItem(storageKey, String(next));
  } catch {
    // The preference still applies for this session if storage is unavailable.
  }
  for (const listener of listeners) listener();
}
