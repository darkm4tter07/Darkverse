// One famous place, close up: data/famous/*.json. From afar the simple shape of data/config/landmarks.json stands there.
//
// Everything is placed from the middle of the place: [along, up, across] in metres. "Along" is the way headingDegrees of
// landmarks.json → famousPlaces points, "across" is to the right of it, where the front is.

import * as z from 'zod';
import { colourName, metres, note, positiveMetres, range, schemaPointer } from './common';

const spot = z.tuple([z.number(), z.number(), z.number()]).meta({ description: 'Metres along, up and across, from the middle of the place (or of its group).' });

const placing = {
  what: z.string().optional().meta({ description: 'Which part this is, for whoever reads the file. Not used by the game.' }),
  at: spot.optional().meta({ description: 'Where the middle of its foot is. Left out = [0, 0, 0].' }),
  turnDegrees: z.number().optional().meta({ description: 'Turned clockwise, seen from above.' }),
  row: z.strictObject({ times: z.number().int().min(2), step: spot }).optional().meta({ description: 'So many of it, each this much further on. `at` is the middle of the row.' }),
  mirror: z.enum(['along', 'across', 'both']).optional().meta({ description: 'The same again on the opposite side: at the other end along, on the other side across, or in all four corners.' }),
  timesAround: z.number().int().min(2).optional().meta({ description: 'So many of it, spread evenly round the middle.' }),
  isFine: z.boolean().optional().meta({ description: 'Small work that is only drawn close by.' }),
};

const block = z.strictObject({
  make: z.literal('block'),
  ...placing,
  shape: z
    .enum(['box', 'cylinder', 'prism', 'cone', 'dome', 'onion', 'spire', 'bell', 'fluted', 'petal', 'wedge', 'disc'])
    .optional()
    .meta({ description: 'Left out = a box. prism = eight sides, onion = a pointed dome, spire = the curved tower of a temple, bell = the foot or head of a column, fluted = a round tower with ribs, petal = a pointed leaf, wedge = a slope that rises along, disc = a flat round plate.' }),
  size: z.tuple([positiveMetres, positiveMetres, positiveMetres]).meta({ description: 'Metres along, up and across.' }),
  topShare: z.number().positive().optional().meta({ description: 'For cylinder, prism, fluted and box: how wide the top is, 1 = as wide as the foot.' }),
  tiltDegrees: z.number().optional().meta({ description: 'Leans over towards where it stands from the middle (away from it below 0).' }),
  colour: colourName,
  feel: z.enum(['solid', 'floor']).optional().meta({ description: 'solid = nobody gets through it. floor = that, and one can stand on top of it. Left out = only to look at.' }),
  isHidden: z.boolean().optional().meta({ description: 'Not drawn: it only stops people, where what one sees is slanted.' }),
});

const arcade = z.strictObject({
  make: z.literal('arcade'),
  ...placing,
  size: z.tuple([positiveMetres, positiveMetres, positiveMetres]).meta({ description: 'The whole wall: metres along, up and across (how thick it is).' }),
  openings: z.number().int().positive().meta({ description: 'How many openings side by side.' }),
  openingMetres: z.tuple([positiveMetres, positiveMetres]).meta({ description: 'How wide and how high each one is.' }),
  sillMetres: metres.optional().meta({ description: 'How far above the foot of the wall they begin: windows.' }),
  arch: z.enum(['pointed', 'round', 'lobed', 'flat']).meta({ description: 'What closes the opening above. lobed = the scalloped arch of the Mughals.' }),
  colour: colourName,
  insideColour: colourName.optional().meta({ description: 'Of the inside of the openings.' }),
  frameColour: colourName.optional().meta({ description: 'A raised band round each opening.' }),
  isBlind: z.boolean().optional().meta({ description: 'The openings are only niches: the wall goes on behind them.' }),
  feel: z.literal('solid').optional().meta({ description: 'The wall stops people; its openings, if they reach the floor, let them through.' }),
});

const stairs = z.strictObject({
  make: z.literal('stairs'),
  ...placing,
  size: z.tuple([positiveMetres, positiveMetres, positiveMetres]).meta({ description: 'How far they reach along (they climb that way), how high they climb, how wide they are.' }),
  steps: z.number().int().positive(),
  colour: colourName,
});

const skin = z.strictObject({
  make: z.literal('skin'),
  ...placing,
  rows: z.array(z.array(spot).min(2)).min(2).meta({ description: 'A bent sheet through these points: rows from below upwards, all with as many points, each row to the right as seen from outside.' }),
  colour: colourName,
});

const escalator = z.strictObject({
  make: z.literal('escalator'),
  ...placing,
  size: z.tuple([positiveMetres, positiveMetres, positiveMetres]).meta({ description: 'As for stairs.' }),
  steps: z.number().int().positive(),
  colour: colourName,
  edgeColour: colourName.meta({ description: 'A line along the edge of each step.' }),
  isDown: z.boolean().optional().meta({ description: 'Left out = it carries people up.' }),
});

const door = z.strictObject({
  make: z.literal('door'),
  ...placing,
  size: z.tuple([positiveMetres, positiveMetres, positiveMetres]).meta({ description: 'How thick, how high and how wide it is; its two leaves draw back to the sides.' }),
  colour: colourName,
  opens: z.enum(['card', 'check', 'exit', 'train']).meta({ description: 'card = for a metro card, check = after the guard has searched somebody, exit = for whoever comes from ahead (along) and not for those from behind, train = while a train stands there.' }),
});

const group = z.strictObject({
  make: z.literal('group'),
  ...placing,
  group: z.string().meta({ description: 'Of `groups` of this file or of data/famous/shared.json.' }),
  scale: z.number().positive().optional(),
  stretch: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]).optional().meta({ description: 'So many times as long, as high and as wide as it is described.' }),
});

const ground = z.strictObject({
  make: z.literal('ground'),
  ...placing,
  kind: z.enum(['lawn', 'paving', 'water']),
  size: z.tuple([positiveMetres, positiveMetres]).meta({ description: 'Metres along and across.' }),
  isRound: z.boolean().optional(),
  colour: colourName,
});

const trees = z.strictObject({
  make: z.literal('trees'),
  ...placing,
  heightMetres: range,
});

const thing = z.discriminatedUnion('make', [block, arcade, skin, stairs, escalator, door, group, ground, trees]);
const groups = z.record(z.string(), z.array(thing));

export const famousPlaceSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  groups: groups.optional(),
  things: z.array(thing).min(1),
});

export const famousGroupsSchema = z.strictObject({ $schema: schemaPointer, note, groups });

export type FamousPlace = z.infer<typeof famousPlaceSchema>;
export type FamousThing = z.infer<typeof thing>;
export type FamousGroups = z.infer<typeof groups>;
