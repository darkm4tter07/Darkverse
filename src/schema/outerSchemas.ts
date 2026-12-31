// Schemas for the files of the city round the detailed map: public/outer/, written by tools/build-outer-area.ts and read by
// the game. They are made to be small. Places are whole decimetres from the tile's north-west corner; in an outline or a line
// every place after the first is counted from the one before it. How a house looks beyond that is worked out by the game (src/world/outerChunk.ts).

import * as z from 'zod';
import { colourName, positiveMetres, roadKind } from './common';
import { flyoverSchema, signalJunctionSchema, zebrasSchema, type Terrain, type WalkingNetwork } from './mapOutputSchemas';

const wholeNumbers = z.array(z.number().int());

function unpackNet({ heights, ...net }: { west: number; north: number; stepMetres: number; columns: number; rows: number; heights: number[] }): Terrain {
  let decimetres = 0;
  return { ...net, heightsMetres: heights.map((change) => (decimetres += change) / 10) };
}

export const outerChunkSchema = z.strictObject({
  key: z.string().regex(/^-?\d+_-?\d+$/),
  houses: z.array(wholeNumbers.min(9)).meta({ description: 'One list per house: [floors, the corner its front wall starts at (-1 = faces no road), shop on the ground floor (1 or 0), then its outline].' }),
  detailedHouses: z
    .array(z.number())
    .refine((numbers) => numbers.length % 7 === 0, { message: 'Seven numbers for each house' })
    .meta({ description: 'The houses of the detailed map, which has files of its own: here only how they look from afar. Flat [x, z of the middle, length, width, compass heading of the length, floors, number of the wall colour, ...] list.' }),
  roads: z.array(z.strictObject({ kind: roadKind, width: z.number().int().positive(), isRaised: z.literal(true).optional().meta({ description: 'It stands above the ground: flyovers.json has its shape, and here it is only for the maps.' }), name: z.number().int().nonnegative().optional().meta({ description: 'Its number in the tile’s roadNames.' }), lanes: z.number().int().positive().optional().meta({ description: 'How many lanes are painted on it; left out = none.' }), line: wholeNumbers.min(4) })),
  rampWalls: wholeNumbers.meta({ description: 'The solid sides of low ramps: flat [x, z, compass heading, length, ...] list.' }),
  poles: z.array(wholeNumbers).meta({ description: 'One flat [x, z, height, ...] list for each road; cables run between the poles of a list.' }),
  parked: wholeNumbers.meta({ description: 'Flat [x, z, compass heading, number of the vehicle type, number of the colour, ...] list.' }),
  kerbs: wholeNumbers.meta({ description: 'The dividers between two carriageways: flat [x and z of the middle, compass heading, length, width, ...] list.' }),
  speedBreakers: wholeNumbers.meta({ description: 'Flat [x, z, compass heading of the road, length across it, ...] list.' }),
  things: wholeNumbers.meta({ description: 'Single things beside the roads: flat [number of the kind in the tile’s thingKinds, x, z, compass heading, ...] list.' }),
  boards: z.array(z.strictObject({ lines: z.array(z.string()).min(1), at: wholeNumbers.length(3).meta({ description: '[x, z, the compass heading the writing faces]' }) })).meta({ description: 'Direction boards over the road (generation-rules.json → outerArea → directionBoards).' }),
});

export const outerTileSchema = z.strictObject({
  key: z.string().regex(/^-?\d+_-?\d+$/),
  roadNames: z.array(z.string()),
  vehicleTypes: z.array(z.string()),
  colours: z.array(colourName),
  thingKinds: z.array(z.string()),
  cover: z.string().meta({ description: 'What grows on each square of the tile, row by row, packed by packCover (src/world/groundCover.ts).' }),
  areas: z.array(z.strictObject({ kind: z.enum(['park', 'water']), outline: wholeNumbers.min(6) })),
  waterLines: z.array(z.strictObject({ width: z.number().int().positive(), isNala: z.boolean().optional(), line: wholeNumbers.min(4) })),
  chunks: z.array(outerChunkSchema),
  tracks: z.array(wholeNumbers.min(4)).meta({ description: 'The railway tracks on the ground, one line each.' }),
  platforms: z.array(wholeNumbers.min(6)).meta({ description: 'Outlines of platforms of the railway that belong to no station.' }),
  railwayStations: z.array(
    z.strictObject({
      name: z.string(),
      hall: z.strictObject({ kind: z.string().meta({ description: 'Of landmarks.json → railwayStations → halls.' }), at: wholeNumbers.length(3).meta({ description: '[x, z, compass heading]; its front is on the right of that.' }) }).nullable(),
      platforms: z.array(wholeNumbers.min(6)).meta({ description: 'Flat [x, z of its middle, width, ...] list from one end to the other.' }),
      bridges: z.array(wholeNumbers.min(4)).meta({ description: 'Flat [x, z, ...] list of the spots on platforms it goes over, from one end to the other.' }),
    }),
  ),
  landmarkKinds: z.array(z.string()),
  landmarks: wholeNumbers.meta({ description: 'Things seen from afar (data/config/landmarks.json): flat [number of the kind in landmarkKinds, x, z, compass heading, height above the ground, size in hundredths of the one described, ...] list.' }),
  cables: wholeNumbers.meta({ description: 'Between the towers of the big power lines: flat [x, z of one tower, x, z of the next, ...] list.' }),
  waysAcross: wholeNumbers.meta({ description: 'The covered ways into metro stations: flat [x, z of the entrance, x, z in the station, height of the station’s deck above the ground, ...] list.' }),
  names: z.array(z.strictObject({ text: z.string(), at: wholeNumbers.length(4).meta({ description: '[x, z, compass heading of the line, height of the deck above the ground]' }) })).meta({ description: 'What stands on the boards of the metro stations.' }),
});

export const outerIndexSchema = z.strictObject({
  overtureRelease: z.string(),
  osmDate: z.string().meta({ description: 'How new the bigger roads and the bridges are.' }),
  bounds: z.strictObject({ minX: z.number(), maxX: z.number(), minZ: z.number(), maxZ: z.number() }).meta({ description: 'How far the player can go.' }),
  tileKeys: z.array(z.string()),
  districtKeys: z.array(z.string()).meta({ description: 'What the game has to know of the city well before the player is there comes in a file for each district (outerDistrictSchema).' }),
  farCover: z
    .strictObject({ firstColumn: z.number().int(), firstRow: z.number().int(), columns: z.number().int().positive(), rows: z.number().int().positive(), cover: z.string() })
    .meta({ description: 'The same for the whole city with one square per chunk, for the ground at the horizon. Counted in chunks from the centre of the map.' }),
});

/** The bigger roads, parks and water of the whole city, for the 2D map: the tiles would be far too much to read for that. Places are decimetres from the centre of the map. */
export const outerOverviewSchema = z.strictObject({
  roads: z.array(z.strictObject({ kind: roadKind, width: z.number().int().positive(), name: z.string().optional(), line: wholeNumbers.min(4) })),
  areas: z.array(z.strictObject({ kind: z.enum(['park', 'water']), outline: wholeNumbers.min(6) })),
  waterLines: z.array(z.strictObject({ width: z.number().int().positive(), isNala: z.boolean().optional(), line: wholeNumbers.min(4) })),
});

/** The ways trains go. Places are decimetres from the centre of the map. */
export const outerTrainsSchema = z.strictObject({
  paths: z.array(
    z.strictObject({
      kind: z.string().meta({ description: 'Of landmarks.json → trains → kinds; after a colon the colour of the line.' }),
      line: wholeNumbers.min(4).meta({ description: 'In the way it is driven.' }),
      heights: wholeNumbers.meta({ description: 'Top of the rails at each point, in decimetres above street level where the player starts.' }),
      stops: wholeNumbers.meta({ description: 'How many metres along it the middle of a train stands in a station.' }),
      stopNames: z.array(z.string()).meta({ description: 'The station of each stop.' }),
    }),
  ),
});
export type TrainPathPacked = z.infer<typeof outerTrainsSchema>['paths'][number];

/** The roads traffic drives on in a district, the detailed map's among them if it lies there, packed: links one after the other with the same looks are one road. */
export const outerTrafficSchema = z.strictObject({
  points: wholeNumbers.meta({ description: 'Flat [x, z, ...] list in decimetres from the centre of the map, each place counted from the one before it.' }),
  roads: z.array(
    z.strictObject({
      kind: roadKind,
      halfWidth: z.number().int().positive().meta({ description: 'In centimetres.' }),
      clearHalfWidth: z.number().int().nonnegative().optional().meta({ description: 'In centimetres; left out = as wide as the road.' }),
      speedKmh: z.number().positive(),
      lanes: z.number().int().positive().optional(),
      isOneWay: z.literal(true).optional(),
      isFlyover: z.literal(true).optional(),
      points: wholeNumbers.min(2).meta({ description: 'The numbers of its points, in the way it is driven.' }),
    }),
  ),
  deckLevels: wholeNumbers.meta({ description: 'Flat [number of the point, height of the road there in decimetres above street level where the player starts, ...] list for the points on flyovers: two roads may cross up there.' }),
  signals: z.array(signalJunctionSchema),
  zebras: zebrasSchema,
  meetsOthersAt: wholeNumbers.meta({ description: 'The numbers of the points on the border of the district, where the roads of the next one go on.' }),
});

export type OuterTraffic = z.infer<typeof outerTrafficSchema>;

/** The same roads as everybody else reads them. */
export function unpackTraffic({ points, roads, deckLevels, signals, zebras, meetsOthersAt }: OuterTraffic): WalkingNetwork & { deckLevels: Map<number, number>; meetsOthersAt: number[] } {
  const network: WalkingNetwork = { points: [], links: [], linkHalfWidths: [], linkClearHalfWidths: [], flyoverLinks: [], linkKinds: [], oneWayLinks: [], linkSpeedsKmh: [], linkLanes: [], signals, zebras };
  points.forEach((change, index) => network.points.push(Math.round(change + (network.points[index - 2] ?? 0) * 10) / 10));
  for (const { kind, halfWidth, clearHalfWidth, speedKmh, lanes, isOneWay, isFlyover, points: along } of roads) {
    along.slice(1).forEach((point, index) => {
      const link = network.linkKinds.length;
      network.links.push(along[index], point);
      network.linkKinds.push(kind);
      network.linkHalfWidths.push(halfWidth / 100);
      network.linkClearHalfWidths.push((clearHalfWidth ?? halfWidth) / 100);
      network.linkSpeedsKmh.push(speedKmh);
      network.linkLanes.push(lanes ?? 0);
      if (isOneWay) network.oneWayLinks.push(link);
      if (isFlyover) network.flyoverLinks.push(link);
    });
  }
  return { ...network, meetsOthersAt, deckLevels: new Map(Array.from({ length: deckLevels.length / 2 }, (_, index) => [deckLevels[index * 2], deckLevels[index * 2 + 1] / 10])) };
}

const packedNetSchema = z
  .strictObject({
    west: z.number(),
    north: z.number(),
    stepMetres: positiveMetres,
    columns: z.number().int().min(2),
    rows: z.number().int().min(2),
    heights: wholeNumbers.meta({ description: 'Row by row in decimetres, each counted from the one before it.' }),
  })
  .refine((net) => net.heights.length === net.columns * net.rows, { message: 'heights needs one number for every point of the net' });

/** How high the land of a district lies, the detailed map included, and the water cut into it (src/world/raisedGround.ts, waterways.ts). Places are decimetres from the centre of the map. */
export const outerLandSchema = z.strictObject({
  terrain: packedNetSchema.transform(unpackNet),
  waterLevels: packedNetSchema.transform(unpackNet),
  water: z.array(z.strictObject({ outline: wholeNumbers.min(6), level: z.number().int().optional() })).meta({ description: 'Whole outlines, in the file of every district they touch. level: how high the water of a pond stands, in centimetres above street level where the player starts.' }),
  waterLines: z.array(z.strictObject({ width: z.number().int().positive(), isNala: z.boolean().optional(), line: wholeNumbers.min(4), levels: wholeNumbers.optional() })).meta({ description: 'levels: how high the water stands at each point, in centimetres.' }),
  causeways: z.array(z.strictObject({ width: z.number().int().positive(), line: wholeNumbers.min(4) })).meta({ description: 'Where a road without a bridge crosses water: there it lies on a bank of earth.' }),
});

/** Everything about a district that is needed further off than its tiles: whatever stands on pillars, the slope of the land, the water in it and the roads of the traffic. */
export const outerDistrictSchema = z.strictObject({ land: outerLandSchema, flyovers: z.array(flyoverSchema), viaducts: z.array(flyoverSchema), traffic: outerTrafficSchema });

export type OuterDistrict = z.infer<typeof outerDistrictSchema>;
export type PackedNet = z.infer<typeof packedNetSchema>;
export type OuterLand = z.infer<typeof outerLandSchema>;
export type OuterOverview = z.infer<typeof outerOverviewSchema>;
export type OuterChunk = z.infer<typeof outerChunkSchema>;
export type OuterTile = z.infer<typeof outerTileSchema>;
export type OuterIndex = z.infer<typeof outerIndexSchema>;
