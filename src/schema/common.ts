// Small building blocks shared by the data file schemas.

import * as z from 'zod';

/** Every data file may point at its JSON Schema, so editors can autocomplete and underline mistakes. */
export const schemaPointer = z.string().optional().meta({ description: 'Path to this file’s JSON Schema, for editor help.' });

/** A free-text reason. JSON has no comments, so "why" lives in these. */
export const note = z.string().optional().meta({ description: 'Why this value is what it is. Not used by the game.' });

/** Colours are always referred to by their name in data/config/palettes.json, never by hex code. */
export const colourName = z.string().min(1).meta({ description: 'A colour name from data/config/palettes.json.' });

export const metres = z.number().nonnegative();
export const positiveMetres = z.number().positive();
export const share = z.number().min(0).max(1).meta({ description: 'A share from 0 (never) to 1 (always).' });

export const range = z
  .strictObject({ min: z.number(), max: z.number() })
  .refine((value) => value.min <= value.max, { message: 'min must not be bigger than max' });

export const sharesByHour = z
  .array(z.strictObject({ hour: z.number().min(0).max(24), share }))
  .min(1)
  .refine((entries) => entries.every((entry, index) => index === 0 || entry.hour > entries[index - 1].hour), { message: 'the hours must go up' })
  .meta({ description: 'A share for each listed hour of the 24-hour game clock, hours going up; between two listed hours the share moves in a straight line, round midnight.' });

export const latLon = z.strictObject({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) });

/** One option in a random pick. Weights don't need to add up to anything. */
export function weighted<Value extends z.ZodType>(value: Value) {
  return z.strictObject({ value, weight: z.number().positive(), note });
}

export const roadKind = z.enum(['main', 'local', 'gali', 'footpath', 'dirt']);
export type RoadKind = z.infer<typeof roadKind>;

export const wallFinish = z.enum(['plaster', 'brick', 'tiles']);
export type WallFinish = z.infer<typeof wallFinish>;

export const balconyRailing = z.enum(['bars', 'block-wall']).meta({ description: 'bars = iron bars; block-wall = a low wall of concrete blocks with square holes.' });

export const footbridgeDeckKind = z.enum(['span', 'ramp', 'stairs']).meta({ description: 'span = the level part over the road, ramp = a slope (or the turn of one), stairs = steps where it slopes.' });

export const areaKind = z.enum(['park', 'water', 'wetland', 'paved', 'cement']);
export type AreaKind = z.infer<typeof areaKind>;

/** Where a fact about a building comes from, best first. Anything not said to be better is a guess. */
export const factSource = z
  .enum(['owner', 'picture', 'estimated', 'guessed'])
  .meta({ description: 'owner = the owner said so, picture = seen in a picture of the place, estimated = worked out from open data (e.g. a height raster), guessed = picked by the map builder.' });
