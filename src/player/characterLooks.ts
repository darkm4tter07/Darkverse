// The player's chosen name and looks, saved in this browser so they're there next visit.
// Every choice must be one of the options in data/config/character.json.

import * as z from 'zod';
import { character } from '../config/worldConfig';

const { options, defaults } = character;
const ids = (list: Array<{ id: string }>) => list.map((option) => option.id) as [string, ...string[]];

export const characterLooksSchema = z.strictObject({
  name: z.string().trim().min(1).max(character.nameLengthMax),
  bodyType: z.enum(ids(options.bodyTypes)),
  skinColour: z.enum(options.skinColours as [string, ...string[]]),
  hairStyle: z.enum(ids(options.hairStyles)),
  hairColour: z.enum(options.hairColours as [string, ...string[]]),
  shirtColour: z.enum(options.shirtColours as [string, ...string[]]),
  trouserColour: z.enum(options.trouserColours as [string, ...string[]]),
  // Only the player's 3D model wears outfits; street people and characters saved before outfits existed have none.
  outfit: z.enum(ids(options.outfits)).optional(),
});
export type CharacterLooks = z.infer<typeof characterLooksSchema>;

// Browser storage can be missing or blocked (private windows), so reads and writes never throw.
const STORAGE_KEY = 'gali-quest:character';

/** The saved character, or null when there isn't one (or it no longer fits the options). */
export function loadCharacterLooks(): CharacterLooks | null {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (!saved) return null;
    const result = characterLooksSchema.safeParse(JSON.parse(saved));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function saveCharacterLooks(looks: CharacterLooks): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(looks));
  } catch {
    // Not saved; the player just picks again next visit.
  }
}

/** A starting point for the creator: the saved character, or the defaults with no name yet. */
export function startingLooks(): CharacterLooks {
  return loadCharacterLooks() ?? { name: '', ...defaults };
}
