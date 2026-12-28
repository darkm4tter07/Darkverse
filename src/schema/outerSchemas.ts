// Schemas for the files of the city round the detailed map: public/outer/, written by tools/build-outer-area.ts and read by
// the game. They are made to be small. Places are whole decimetres from the tile's north-west corner; in an outline or a line
// every place after the first is counted from the one before it. How a house looks beyond that is worked out by the game (src/world/outerChunk.ts).

import * as z from 'zod';
import { colourName, roadKind } from './common';
import { flyoverSchema } from './mapOutputSchemas';

const wholeNumbers = z.array(z.number().int());

export const outerChunkSchema = z.strictObject({
  key: z.string().regex(/^-?\d+_-?\d+$/),
  houses: z.array(wholeNumbers.min(9)).meta({ description: 'One list per house: [floors, the corner its front wall starts at (-1 = faces no road), shop on the ground floor (1 or 0), then its outline].' }),
  detailedHouses: z
    .array(z.number())
    .refine((numbers) => numbers.length % 7 === 0, { message: 'Seven numbers for each house' })
    .meta({ description: 'The houses of the detailed map, which has files of its own: here only how they look from afar. Flat [x, z of the middle, length, width, compass heading of the length, floors, number of the wall colour, ...] list.' }),
  roads: z.array(z.strictObject({ kind: roadKind, width: z.number().int().positive(), isRaised: z.literal(true).optional().meta({ description: 'It stands above the ground: flyovers.json has its shape, and here it is only for the maps.' }), name: z.number().int().nonnegative().optional().meta({ description: 'Its number in the tile’s roadNames.' }), line: wholeNumbers.min(4) })),
  rampWalls: wholeNumbers.meta({ description: 'The solid sides of low ramps: flat [x, z, compass heading, length, ...] list.' }),
  poles: z.array(wholeNumbers).meta({ description: 'One flat [x, z, height, ...] list for each road; cables run between the poles of a list.' }),
  parked: wholeNumbers.meta({ description: 'Flat [x, z, compass heading, number of the vehicle type, number of the colour, ...] list.' }),
  trees: wholeNumbers.meta({ description: 'Flat [x, z, height, ...] list.' }),
});

export const outerTileSchema = z.strictObject({
  key: z.string().regex(/^-?\d+_-?\d+$/),
  roadNames: z.array(z.string()),
  vehicleTypes: z.array(z.string()),
  colours: z.array(colourName),
  areas: z.array(z.strictObject({ kind: z.enum(['park', 'water']), outline: wholeNumbers.min(6) })),
  waterLines: z.array(z.strictObject({ width: z.number().int().positive(), isNala: z.boolean().optional(), line: wholeNumbers.min(4) })),
  chunks: z.array(outerChunkSchema),
});

export const outerIndexSchema = z.strictObject({
  overtureRelease: z.string(),
  osmDate: z.string().meta({ description: 'How new the bigger roads and the bridges are.' }),
  bounds: z.strictObject({ minX: z.number(), maxX: z.number(), minZ: z.number(), maxZ: z.number() }).meta({ description: 'How far the player can go.' }),
  tileKeys: z.array(z.string()),
});

/** The bigger roads, parks and water of the whole city, for the 2D map: the tiles would be far too much to read for that. Places are decimetres from the centre of the map. */
export const outerOverviewSchema = z.strictObject({
  roads: z.array(z.strictObject({ kind: roadKind, width: z.number().int().positive(), name: z.string().optional(), line: wholeNumbers.min(4) })),
  areas: z.array(z.strictObject({ kind: z.enum(['park', 'water']), outline: wholeNumbers.min(6) })),
  waterLines: z.array(z.strictObject({ width: z.number().int().positive(), isNala: z.boolean().optional(), line: wholeNumbers.min(4) })),
});

/** Everything of the outer city that stands on pillars. It is in one file, because one flyover crosses many tiles. */
export const outerFlyoversSchema = z.strictObject({ flyovers: z.array(flyoverSchema), viaducts: z.array(flyoverSchema) });

export type OuterOverview = z.infer<typeof outerOverviewSchema>;
export type OuterChunk = z.infer<typeof outerChunkSchema>;
export type OuterTile = z.infer<typeof outerTileSchema>;
export type OuterIndex = z.infer<typeof outerIndexSchema>;
