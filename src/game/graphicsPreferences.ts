// The player's own graphics choices (Settings → Graphics and Shadows), remembered in this browser.
// Until they choose, the device's start level from data/config/scene.json → graphics is used.

import * as z from 'zod';
import { fillIn, scene as sceneSettings, screens } from '../config/worldConfig';

const { levels, startLevel } = sceneSettings.graphics;
type GraphicsLevel = (typeof levels)[number];

// Both are optional: a player may have set only one of the two rows.
const graphicsPreferencesSchema = z.object({ levelId: z.string().optional(), shadows: z.boolean().optional() });
type GraphicsPreferences = z.infer<typeof graphicsPreferencesSchema>;

// Browser storage can be missing or blocked (private windows), so reads and writes never throw.
const STORAGE_KEY = 'gali-quest:graphics';

function savedPreferences(): GraphicsPreferences {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    const result = graphicsPreferencesSchema.safeParse(saved ? JSON.parse(saved) : {});
    return result.success ? result.data : {};
  } catch {
    return {};
  }
}

function levelWithId(levelId: string | undefined): GraphicsLevel | undefined {
  return levels.find((level) => level.id === levelId);
}

const saved = savedPreferences();
const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;
// A saved level that scene.json no longer has falls back to the device's start level.
let currentLevel = levelWithId(saved.levelId) ?? levelWithId(isTouchDevice ? startLevel.touchDevices : startLevel.computers)!;
let shadowsOn = saved.shadows ?? currentLevel.shadows;

/** Smooth edges can't be switched while the page is open, so this is the level's value from when it loaded. */
export const smoothEdgesAtPageLoad = currentLevel.smoothEdges;

function remember(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ levelId: currentLevel.id, shadows: shadowsOn }));
  } catch {
    // Not saved; the choice lasts until the page is closed.
  }
}

export function graphicsLevel(): GraphicsLevel {
  return currentLevel;
}

export function shadowsAreOn(): boolean {
  return shadowsOn;
}

/** Steps to the next level (after the last comes the first) and puts shadows where that level starts them. */
export function pickNextGraphicsLevel(): void {
  currentLevel = levels[(levels.indexOf(currentLevel) + 1) % levels.length];
  shadowsOn = currentLevel.shadows;
  remember();
}

export function toggleShadows(): void {
  shadowsOn = !shadowsOn;
  remember();
}

/** What a settings row's label can show, e.g. "Shadows: {shadows}" (screens.json). */
export function settingsLabelValues(): Record<string, string> {
  const words = screens.menu.settingWords;
  const needsReload = currentLevel.smoothEdges !== smoothEdgesAtPageLoad;
  return {
    graphics: needsReload ? fillIn(words.levelAfterReload, { level: currentLevel.name }) : currentLevel.name,
    shadows: shadowsOn ? words.on : words.off,
  };
}
