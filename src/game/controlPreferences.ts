// How the player wants the phone controls (Settings → Controls), remembered in this browser.
// The options are in data/config/touch-controls.json; until they choose, the first of each is used.

import { storageKey } from '../config/browserStorage';
import { touchControls } from '../config/worldConfig';

const { choices } = touchControls;
export type ControlChoice = keyof typeof choices;
type OptionOf<Choice extends ControlChoice> = (typeof choices)[Choice][number];

export const isTouchScreen = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

// Browser storage can be missing or blocked (private windows), so reads and writes never throw.
const STORAGE_KEY = storageKey('controls');

function savedIds(): Partial<Record<ControlChoice, unknown>> {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}');
    return typeof saved === 'object' && saved !== null ? saved : {};
  } catch {
    return {};
  }
}

const pickedIds = savedIds();
const listeners: Array<() => void> = [];

/** What is chosen now. An option the data file no longer has falls back to the first. */
export function controlChoice<Choice extends ControlChoice>(choice: Choice): OptionOf<Choice> {
  const options: OptionOf<Choice>[] = choices[choice];
  return options.find((option) => option.id === pickedIds[choice]) ?? options[0];
}

/** How sprinting works now. The arrows are always pushed all the way, so with them "push the stick" cannot be it. */
export function sprintControl(): OptionOf<'sprintWith'> {
  const chosen = controlChoice('sprintWith');
  return chosen.id === 'push' && controlChoice('walkWith').id === 'arrows' ? choices.sprintWith.find((option) => option.id !== 'push')! : chosen;
}

/** Steps to the next option; after the last comes the first. */
export function pickNextControl(choice: ControlChoice): void {
  const shown = choice === 'sprintWith' ? sprintControl() : controlChoice(choice);
  const ids = choices[choice].map((option) => option.id as string).filter((id) => id !== 'push' || controlChoice('walkWith').id !== 'arrows');
  pickedIds[choice] = ids[(ids.indexOf(shown.id) + 1) % ids.length];
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(pickedIds));
  } catch {
    // Not saved; the choice lasts until the page is closed.
  }
  for (const tell of listeners) tell();
}

export function onControlsChanged(listener: () => void): void {
  listeners.push(listener);
}

/** What a settings row's label can show, e.g. "Walk with: {walkWith}" (screens.json). */
export function controlLabelValues(): Record<ControlChoice, string> {
  return { walkWith: controlChoice('walkWith').label, sprintWith: sprintControl().label, steerWith: controlChoice('steerWith').label, buttonSize: controlChoice('buttonSize').label };
}
