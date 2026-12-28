// How long the player wants one game day to take (Settings → Day and night), remembered in this browser.
// Until they choose, it is data/config/sky.json → dayNight → realMinutesPerDay.

import { storageKey } from '../config/browserStorage';
import { sky } from '../config/worldConfig';

const { realMinutesPerDay, playerCanSetMinutes } = sky.dayNight;

// Browser storage can be missing or blocked (private windows), so reads and writes never throw.
const STORAGE_KEY = storageKey('day-length-minutes');

/** A number of minutes moved onto the slider's nearest step, inside its limits. */
function onTheSlider(minutes: number): number {
  const { min, max, step } = playerCanSetMinutes;
  return Math.min(max, Math.max(min, min + Math.round((minutes - min) / step) * step));
}

function savedMinutes(): number | null {
  try {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(saved) && saved > 0 ? onTheSlider(saved) : null;
  } catch {
    return null;
  }
}

let currentMinutes = savedMinutes() ?? realMinutesPerDay;

/** Minutes of play for one whole game day, right now. */
export function dayLengthMinutes(): number {
  return currentMinutes;
}

export function setDayLengthMinutes(minutes: number): void {
  currentMinutes = onTheSlider(minutes);
  try {
    window.localStorage.setItem(STORAGE_KEY, String(currentMinutes));
  } catch {
    // Not saved; the choice lasts until the page is closed.
  }
}

/** The slider's ends and step, for the settings row. */
export const dayLengthLimits = playerCanSetMinutes;
