// A phone that runs out of memory closes the page without a word, and opening it again would only do the same.
// So the level the page starts with is on trial until the game has run for a while: a page that finds the trial
// of the one before it unfinished knows that level was too much (graphicsPreferences.ts then takes a lower one).

import { storageKey } from '../config/browserStorage';
import { scene as sceneSettings } from '../config/worldConfig';

const STORAGE_KEY = storageKey('graphics-trial');

function readTrial(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeTrial(levelId: string | null): void {
  try {
    if (levelId === null) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, levelId);
  } catch {
    // Not saved: a crash then goes unnoticed, as before.
  }
}

/** The level the page before this one crashed on, or null. */
export const levelThatCrashed = typeof window === 'undefined' ? null : readTrial();

let isOver = true;
/** Call when the page starts. A page the player leaves or puts away has not crashed, so the trial stops while it is out of sight. */
export function startGraphicsTrial(levelId: string): void {
  isOver = false;
  writeTrial(levelId);
  document.addEventListener('visibilitychange', () => {
    if (!isOver) writeTrial(document.visibilityState === 'hidden' ? null : levelId);
  });
  window.addEventListener('pagehide', () => writeTrial(null));
}

let secondsPlayed = 0;
/** Call every frame while playing. */
export function continueGraphicsTrial(secondsPassed: number): void {
  if (isOver) return;
  secondsPlayed += secondsPassed;
  if (secondsPlayed < sceneSettings.graphics.trialSeconds) return;
  isOver = true;
  writeTrial(null);
}
