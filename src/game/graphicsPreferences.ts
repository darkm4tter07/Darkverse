// The player's own graphics choices (Settings → Graphics and Shadows), remembered in this browser.
// Until they choose, the device's start level from data/config/scene.json → graphics is used.

import * as z from 'zod';
import { fillIn, scene as sceneSettings, screens } from '../config/worldConfig';
import { levelThatCrashed, startGraphicsTrial } from './graphicsTrial';

const { startLevel, touchDeviceLimits } = sceneSettings.graphics;
// The map tools share some of the game's code and run without a browser: the plainest level will do there.
const isInBrowser = typeof window !== 'undefined';
const isTouchDevice = isInBrowser && window.matchMedia('(pointer: coarse)').matches;
/** A phone closes a page that takes too much memory, so there the levels leave out what costs the most of it. */
const levels = sceneSettings.graphics.levels.map((level) =>
  isTouchDevice
    ? { ...level, spareChunks: Math.min(level.spareChunks, touchDeviceLimits.spareChunks), edgeSamples: level.edgeSamples > touchDeviceLimits.edgeSamples ? touchDeviceLimits.edgeSamples : level.edgeSamples }
    : level,
);
const { handmadeWallDotsPerMetre: fullDotsPerMetre, handmadeLetterDots } = sceneSettings.graphics;
/** How many dots a metre of a ground floor put in by hand gets in its picture. On a phone only a wall with small writing gets more than the least. */
export function handmadeWallDotsFor(smallestLettersMetres: number): number {
  return isTouchDevice ? Math.min(fullDotsPerMetre, Math.max(touchDeviceLimits.handmadeWallDotsPerMetre, Math.ceil(handmadeLetterDots / smallestLettersMetres))) : fullDotsPerMetre;
}
type GraphicsLevel = (typeof levels)[number];

// Both are optional: a player may have set only one of the two rows.
const graphicsPreferencesSchema = z.object({ levelId: z.string().optional(), shadows: z.boolean().optional() });
type GraphicsPreferences = z.infer<typeof graphicsPreferencesSchema>;

// Browser storage can be missing or blocked (private windows), so reads and writes never throw.
// "2": the first kind saved the level's own shadows as if the player had chosen them.
const STORAGE_KEY = 'gali-quest:graphics-2';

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

/** Graphics built into the processor share its memory and manage a fraction of what a card of its own does. */
function hasWeakGraphicsChip(): boolean {
  const context = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' });
  if (!context) return true;
  const names = context.getExtension('WEBGL_debug_renderer_info');
  const chipName = String(context.getParameter(names ? names.UNMASKED_RENDERER_WEBGL : context.RENDERER));
  // Browsers allow only a few of these at a time.
  context.getExtension('WEBGL_lose_context')?.loseContext();
  return startLevel.weakGraphicsChips.some((word) => chipName.includes(word));
}

const saved = savedPreferences();
// For testing: ?graphics=low in the address, like ?hour and ?weather (sky.json). It is not remembered.
const levelInAddress = isInBrowser ? levelWithId(new URLSearchParams(window.location.search).get('graphics') ?? undefined) : undefined;
// A saved level that scene.json no longer has falls back to the device's start level.
let currentLevel = !isInBrowser ? levels[0] : levelInAddress ?? levelWithId(saved.levelId) ?? levelWithId(isTouchDevice ? startLevel.touchDevices : hasWeakGraphicsChip() ? startLevel.weakComputers : startLevel.computers)!;
/** Only what the player set with the Shadows row; undefined = as the level has it. */
let chosenShadows = levelInAddress ? undefined : saved.shadows;

/** What the page before this one crashed on and what is used instead, for telling the player; null when all went well. */
export const loweredGraphics = lowerAfterCrash();
function lowerAfterCrash(): { from: string; to: string } | null {
  const crashedAt = levels.findIndex((level) => level.id === levelThatCrashed);
  // On the lowest level there is nothing left to take away.
  if (levelInAddress || crashedAt < 1) return null;
  currentLevel = levels[crashedAt - 1];
  remember();
  return { from: levels[crashedAt].name, to: currentLevel.name };
}
if (isInBrowser && !levelInAddress) startGraphicsTrial(currentLevel.id);

/** Smooth edges can't be switched while the page is open, so this is the level's value from when it loaded. */
export const edgeSamplesAtPageLoad = currentLevel.edgeSamples;
/** The same for bumps, shine and wet streets: every material is made once, when the page loads. */
export const richSurfacesAtPageLoad = currentLevel.richSurfaces;

function remember(): void {
  if (levelInAddress) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ levelId: currentLevel.id, shadows: chosenShadows }));
  } catch {
    // Not saved; the choice lasts until the page is closed.
  }
}

export function graphicsLevel(): GraphicsLevel {
  return currentLevel;
}

export function shadowsAreOn(): boolean {
  return chosenShadows ?? currentLevel.shadows;
}

/** Steps to the next level (after the last comes the first) and puts shadows where that level starts them. */
export function pickNextGraphicsLevel(): void {
  currentLevel = levels[(levels.indexOf(currentLevel) + 1) % levels.length];
  chosenShadows = undefined;
  remember();
}

export function toggleShadows(): void {
  chosenShadows = !shadowsAreOn();
  remember();
}

/** What a settings row's label can show, e.g. "Shadows: {shadows}" (screens.json). */
export function settingsLabelValues(): Record<string, string> {
  const words = screens.menu.settingWords;
  const needsReload = currentLevel.edgeSamples !== edgeSamplesAtPageLoad || currentLevel.richSurfaces !== richSurfacesAtPageLoad;
  return {
    graphics: needsReload ? fillIn(words.levelAfterReload, { level: currentLevel.name }) : currentLevel.name,
    shadows: shadowsAreOn() ? words.on : words.off,
  };
}
