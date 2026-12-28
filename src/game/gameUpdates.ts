// Tells the player about new versions of the game: that the one now loading is new to them, and that a newer one came out while they play.
// Words and timing: data/config/screens.json → updates.

import { storageKey } from '../config/browserStorage';
import { thisBuild } from '../config/gameFiles';
import { screens } from '../config/worldConfig';
import { loadCharacterLooks } from '../player/characterLooks';

// Browser storage can be missing or blocked (private windows), so reads and writes never throw.
const STORAGE_KEY = storageKey('build');

function lastPlayedBuild(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

const buildBefore = lastPlayedBuild();
// Whoever has a character but no build played before builds were remembered. With neither, it is their first visit: nothing to update.
let isNew = buildBefore === null ? loadCharacterLooks() !== null : buildBefore !== thisBuild;

/** Whether this player had an older version of the game the last time they played. */
export const isNewUpdate = (): boolean => isNew;

/** Call once everything has loaded, so an update broken off halfway is still called one the next time. */
export function rememberThisBuild(): void {
  isNew = false;
  try {
    window.localStorage.setItem(STORAGE_KEY, thisBuild);
  } catch {
    // Not saved; the next visit only looks like the first one.
  }
}

/** Asks the server every few minutes which build it has, and calls back once, when that is no longer the one running here. */
export function whenNewerBuildIsOut(tellPlayer: () => void): void {
  // The dev server has no builds.
  if (import.meta.env.DEV) return;
  const timer = window.setInterval(async () => {
    try {
      const answer = await fetch(`${import.meta.env.BASE_URL}build.json`, { cache: 'no-store' });
      if (!answer.ok) return;
      const { build } = (await answer.json()) as { build: string };
      if (build === thisBuild) return;
    } catch {
      // Offline for a moment: the next check will tell.
      return;
    }
    window.clearInterval(timer);
    tellPlayer();
  }, screens.updates.checkEveryMinutes * 60_000);
}
