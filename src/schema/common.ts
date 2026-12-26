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

export const wallFinish = z.enum(['plaster', 'brick', 'tiles', 'pattern-tiles', 'cladding']).meta({ description: 'tiles = square tiles of one colour, pattern-tiles = light and dark ones by turns, cladding = long thin tiles laid like bricks.' });
export type WallFinish = z.infer<typeof wallFinish>;

export const balconyRailing = z.enum(['bars', 'block-wall', 'panel']).meta({ description: 'bars = iron bars; block-wall = a low wall of concrete blocks with square holes; panel = a low solid wall with a steel rail on top.' });

export const entranceKind = z.enum(['steps', 'steps-per-shop', 'terrace', 'ramp', 'steps-and-ramp']).meta({
  description: 'How you get from the street up to the floor of a house: steps = one flight, steps-per-shop = one for each shop with gaps between, terrace = a raised strip along the front with a few steps up to it, ramp = a cement slope, steps-and-ramp = both side by side.',
});
export type EntranceKind = z.infer<typeof entranceKind>;

export const footbridgeDeckKind = z.enum(['span', 'ramp', 'stairs']).meta({ description: 'span = the level part over the road, ramp = a slope (or the turn of one), stairs = steps where it slopes.' });

export const areaKind = z.enum(['park', 'water', 'wetland', 'paved', 'cement']);
export type AreaKind = z.infer<typeof areaKind>;

/** Where a fact about a building comes from, best first. Anything not said to be better is a guess. */
export const factSource = z
  .enum(['owner', 'picture', 'estimated', 'guessed'])
  .meta({ description: 'owner = the owner said so, picture = seen in a picture of the place, estimated = worked out from open data (e.g. a height raster), guessed = picked by the map builder.' });

const fromTo = z.tuple([z.number(), z.number()]);
const place = z.tuple([z.number(), z.number(), z.number()]);

/** One ground floor wall of a real house, put in by hand. */
export const handmadeWall = z.strictObject({
  wallColour: colourName,
  paint: z
    .array(
      z
        .strictObject({
          along: fromTo,
          up: fromTo,
          colour: colourName.optional().meta({ description: 'Left out = only the words, on what is painted under them.' }),
          isShutter: z.boolean().optional().meta({ description: 'Draws the ribs of a rolling shutter over it.' }),
          isBrick: z.boolean().optional().meta({ description: 'Bare bricks instead of the colour, which is then that of the mortar.' }),
          words: z.array(z.string()).min(1).optional().meta({ description: 'One entry per line. Names of shops and brands as plain letters; no logos, no phone numbers.' }),
          wordsColour: colourName.optional(),
          isUpright: z.boolean().optional().meta({ description: 'The words run from the bottom to the top.' }),
        })
        .refine(({ words, wordsColour }) => (words === undefined) === (wordsColour === undefined), { message: 'words and wordsColour go together' }),
    )
    .meta({ description: 'What is painted on the wall, each over the ones before it.' }),
  openings: z.array(z.strictObject({ along: fromTo, up: fromTo, depthMetres: positiveMetres, colour: colourName })).default([]).meta({ description: 'Holes one can look in through: an open shop, a door. They may not lie above each other.' }),
  blocks: z.array(z.strictObject({ along: fromTo, out: fromTo, up: fromTo, colour: colourName, isSolid: z.boolean().optional().meta({ description: 'People can walk up on it (a step) and wheels bump against it.' }) })).default([]),
  ramps: z.array(z.strictObject({ along: fromTo, out: fromTo, up: fromTo, colour: colourName })).default([]).meta({ description: 'Slopes one can walk up: highest at the wall, down to the street.' }),
  awnings: z.array(z.strictObject({ along: fromTo, outMetres: positiveMetres, up: fromTo, colour: colourName })).default([]).meta({ description: 'Sheets of tin or cloth sloping away from the wall: up is the height of the outer edge and of the one at the wall.' }),
  stock: z.array(z.strictObject({ along: fromTo, up: fromTo, inwardMetres: metres, kind: z.enum(['shelves', 'hanging packets', 'jars', 'cans']), colours: z.array(colourName).min(1) })).default([]).meta({ description: 'What an open shop sells, spread over this much of it.' }),
  bars: z.array(z.strictObject({ from: place, to: place, thicknessMetres: positiveMetres, colour: colourName })).default([]).meta({ description: 'Straight bars and planks between two places, each [along, out, up].' }),
  railings: z.array(z.strictObject({ from: place, to: place, heightMetres: positiveMetres, barEveryMetres: positiveMetres, colour: colourName })).default([]).meta({ description: 'Railings with upright bars; from and to are where their feet stand, each [along, out, up].' }),
  sackPiles: z.array(z.strictObject({ along: fromTo, inwardMetres: metres, upMetres: metres, layers: z.number().int().positive(), colours: z.array(colourName).min(1) })).default([]),
}).meta({ description: 'Measured in metres from the left end of the wall as seen from the street, out from the wall, and up from the street.' });
