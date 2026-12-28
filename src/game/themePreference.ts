// The look of the screens (Settings → Theme), remembered in this browser. The themes are in data/config/screens.json;
// until the player chooses, the first is used. What each looks like is in src/style.css and src/theme-story.css.

import { storageKey } from '../config/browserStorage';
import { screens } from '../config/worldConfig';

const { themes } = screens;

// Browser storage can be missing or blocked (private windows), so reads and writes never throw.
const STORAGE_KEY = storageKey('theme');

function savedThemeId(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

let currentTheme = themes.find((theme) => theme.id === savedThemeId()) ?? themes[0];

export function showTheme(): void {
  document.documentElement.dataset.theme = currentTheme.id;
}

/** Steps to the next theme; after the last comes the first. */
export function pickNextTheme(): void {
  currentTheme = themes[(themes.indexOf(currentTheme) + 1) % themes.length];
  showTheme();
  try {
    window.localStorage.setItem(STORAGE_KEY, currentTheme.id);
  } catch {
    // Not saved; the choice lasts until the page is closed.
  }
}

/** What a settings row's label can show: "Theme: {theme}" (screens.json). */
export function themeLabelValues(): Record<string, string> {
  return { theme: currentTheme.label };
}
