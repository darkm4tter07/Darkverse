// Saving progress to a file on the player's computer, and reading one back.
// Used from the main menu's Settings and from the pause menu's Settings.

import { screens } from '../config/worldConfig';
import type { GameState } from '../game/gameState';

export function exportSaveFile(state: GameState): void {
  const file = new Blob([JSON.stringify(state.toSaveData(), null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = screens.saveFileName;
  link.click();
  URL.revokeObjectURL(link.href);
}

/** Lets the player pick a save file; `onContents` gets what's in it, `onUnreadable` runs if it isn't JSON. */
export function pickSaveFile(onContents: (contents: unknown) => void, onUnreadable: () => void): void {
  const filePicker = document.createElement('input');
  filePicker.type = 'file';
  filePicker.accept = 'application/json,.json';
  filePicker.addEventListener('change', async () => {
    const file = filePicker.files?.[0];
    if (!file) return;
    try {
      onContents(JSON.parse(await file.text()));
    } catch {
      onUnreadable();
    }
  });
  filePicker.click();
}
