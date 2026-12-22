// Schemas for the files the map builder writes to public/chunks/ and the game reads.
// All positions are world metres from the map centre (see src/world/projection.ts),
// stored as flat [x, z, x, z, ...] lists to keep the files small.

import * as z from 'zod';
import { areaKind, colourName, positiveMetres, roadKind, wallFinish } from './common';

const flatPoints = z
  .array(z.number())
  .refine((numbers) => numbers.length % 2 === 0, { message: 'Points come in x, z pairs' });

export const roadPieceSchema = z.strictObject({
  osmWayId: z.number().int().meta({ description: 'The OSM road this piece belongs to; use it in data/reality/roads.json.' }),
  kind: roadKind,
  widthMetres: positiveMetres,
  widthSource: z
    .enum(['reality', 'osm', 'observed', 'measured', 'rule'])
    .meta({ description: 'reality = hand correction, osm = width tag set by an OSM mapper, observed = marked by a person on the satellite picture, measured = from satellite outlines, rule = guessed from the OSM road type.' }),
  points: flatPoints.refine((numbers) => numbers.length >= 4, { message: 'A road piece needs at least 2 points' }),
});

export const buildingSchema = z.strictObject({
  id: z.string(),
  // Where the outline came from: an OSM mapper, a machine tracing satellite images
  // (Google / Microsoft, via Overture), or the map builder filling an empty plot.
  source: z.enum(['osm', 'satellite', 'generated']),
  footprint: flatPoints.refine((numbers) => numbers.length >= 6, { message: 'A footprint needs at least 3 corners' }),
  floors: z.number().int().positive(),
  wallColour: colourName,
  wallFinish,
  roofColour: colourName,
  shopFront: z.boolean(),
  waterTank: z.strictObject({ x: z.number(), z: z.number(), colour: colourName }).nullable(),
  frontEdge: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .meta({ description: 'Index of the footprint corner where the wall facing the road starts; null when no road is near.' }),
  stairRoom: z.boolean(),
  balconies: z.boolean(),
  laundry: z.boolean(),
});

export const parkedVehicleSchema = z.strictObject({
  id: z.string().meta({ description: 'Stable name, so the game knows which parked vehicle the player has taken.' }),
  type: z.string().meta({ description: 'A vehicle name from street-styles.json → vehicles.' }),
  x: z.number(),
  z: z.number(),
  headingDegrees: z.number(),
  colour: colourName,
});

/** A flat list of numbers that come in groups, e.g. x, z, heading for every sewer cover. */
function flatGroupsOf(groupSize: number, description: string) {
  return z
    .array(z.number())
    .refine((numbers) => numbers.length % groupSize === 0, { message: `Numbers come in groups of ${groupSize}` })
    .meta({ description });
}

// Headings are compass degrees of the road's direction at that spot: 0 = north (-z), 90 = east (+x).
export const roadDetailsSchema = z.strictObject({
  speedBreakers: flatGroupsOf(5, 'Flat [x, z, headingDegrees, lengthAcrossRoadMetres, painted (1 or 0), ...] list.'),
  manholes: flatGroupsOf(3, 'Sewer covers. Flat [x, z, headingDegrees, ...] list.'),
  potholes: flatGroupsOf(5, 'Flat [x, z, headingDegrees, lengthMetres, widthMetres, ...] list.'),
  dividers: flatGroupsOf(5, 'Straight pieces of a highway’s divider: a kerb with a railing on it. Flat [middleX, middleZ, headingDegrees, lengthMetres, kerbWidthMetres, ...] list.'),
  drains: flatGroupsOf(5, 'Straight pieces of side drain (nala). Flat [middleX, middleZ, headingDegrees, lengthMetres, covered (1 or 0), ...] list.'),
});

export const chunkSchema = z.strictObject({
  key: z.string().regex(/^-?\d+_-?\d+$/),
  roads: z.array(roadPieceSchema),
  buildings: z.array(buildingSchema),
  trees: z
    .array(z.number())
    .refine((numbers) => numbers.length % 3 === 0, { message: 'Trees come in x, z, height triples' })
    .meta({ description: 'Flat [x, z, heightMetres, ...] list.' }),
  poles: z
    .array(z.number())
    .refine((numbers) => numbers.length % 3 === 0, { message: 'Poles come in x, z, height triples' })
    .meta({ description: 'Electric poles. Flat [x, z, heightMetres, ...] list.' }),
  wires: z
    .array(z.number())
    .refine((numbers) => numbers.length % 6 === 0, { message: 'Wires come as x, y, z, x, y, z (start and end)' })
    .meta({ description: 'Overhead cables, each from one point to another; the droop is added when drawn.' }),
  parkedVehicles: z.array(parkedVehicleSchema),
  sheds: flatGroupsOf(6, 'Parking sheds: a tin roof on posts. Flat [middleX, middleZ, headingDegrees (the way its long side runs), lengthMetres, depthMetres, heightMetres, ...] list.'),
  roadDetails: roadDetailsSchema,
  fences: z
    .record(z.string(), flatGroupsOf(4, 'Straight pieces of fence. Flat [middleX, middleZ, headingDegrees, lengthMetres, ...] list.'))
    .meta({ description: 'Fences and walls from data/reality/roadside.json, keyed by kind (street-styles.json → fences → kinds says how each looks).' }),
  roadsideThings: z
    .array(z.strictObject({ kind: z.string(), x: z.number(), z: z.number(), headingDegrees: z.number() }))
    .meta({ description: 'Single things from data/reality/roadside.json: a flagpole, a hoarding, a transformer (street-styles.json → roadsideThings → kinds).' }),
  stillPeople: z
    .array(z.strictObject({ type: z.string(), x: z.number(), z: z.number(), headingDegrees: z.number(), pose: z.enum(['standing', 'sitting']) }))
    .meta({ description: 'People who stay where they are: shopkeepers sitting in front of their shops (generation-rules.json → shopkeepers) and people placed by hand (data/reality/roadside.json → people). type is an id from npc-types.json; headingDegrees is the way they face.' }),
});

export const areaSchema = z.strictObject({ kind: areaKind, name: z.string().optional(), outline: flatPoints });

/** A canal or stream mapped as a centre line with a width, not an outline. */
export const waterLineSchema = z.strictObject({
  name: z.string().optional(),
  widthMetres: positiveMetres,
  points: flatPoints,
  isNala: z.boolean().optional().meta({ description: 'true for the far ends of the nala, beyond its sunken stretch: painted flat like a canal, but in the nala’s dark colour.' }),
});

/**
 * The nala: the dirty canal the player can climb down into. Only the stretch along the map is here,
 * dug into the ground; its far ends are ordinary water lines. What each number means across the
 * channel is explained in data/config/generation-rules.json → nala.
 */
export const nalaSchema = z.strictObject({
  name: z.string().optional(),
  waterWidthMetres: positiveMetres,
  bankWidthMetres: positiveMetres,
  waterSurfaceBelowGroundMetres: positiveMetres,
  centreLine: flatPoints
    .refine((numbers) => numbers.length >= 4, { message: 'The nala needs at least 2 points' })
    .meta({ description: 'Evenly spaced points down the middle of the water.' }),
  bedDepthsMetres: flatGroupsOf(
    3,
    'How deep the water is at each centre-line point: flat [leftOfMiddle, middle, rightOfMiddle, ...]. Left and right are halfway to the water’s edges; at the edges the depth is 0. Left is the side on your left when walking along the centre line.',
  ),
  walls: flatGroupsOf(6, 'The pieces of the low wall along both banks. Flat [startX, startZ, endX, endZ, heightMetres, standing (1 = solid, 0 = crumbled rubble anyone can cross), ...] list.'),
  litter: z
    .record(z.string(), flatGroupsOf(4, 'Flat [x, z, sizeMetres, turnDegrees, ...] list.'))
    .meta({ description: 'Garbage, bushes and the rest, keyed by kind (street-styles.json → nala → litter says how each is drawn).' }),
});

/**
 * A road that stands higher than the ground around it, on a bank. The ground is at the line's own
 * height within flatHalfWidthMetres of it, then slopes down to street level over slopeWidthMetres.
 * src/world/raisedGround.ts turns these into "how high is the ground here".
 */
export const raisedRoadSchema = z.strictObject({
  name: z.string(),
  centreLine: flatPoints.refine((numbers) => numbers.length >= 4, { message: 'A raised road needs at least 2 points' }).meta({ description: 'Evenly spaced points down the middle of the road.' }),
  heightsMetres: z.array(z.number().nonnegative()).meta({ description: 'How high the road stands at each centre-line point; 0 at both ends, where it meets the street.' }),
  flatHalfWidthMetres: positiveMetres,
  slopeWidthMetres: positiveMetres,
});

export const manifestSchema = z.strictObject({
  generatedAt: z.string(),
  chunkSizeMetres: positiveMetres,
  bounds: z.strictObject({ minX: z.number(), maxX: z.number(), minZ: z.number(), maxZ: z.number() }),
  chunkKeys: z.array(z.string()),
  buildingCount: z.number().int().nonnegative().meta({ description: 'How many buildings the whole map has; the crowd is sized from it (npc-spawns.json → residents).' }),
  // Parks and water are few and some are huge (the canal crosses every chunk), so
  // they're always loaded instead of being cut into chunks.
  areas: z.array(areaSchema),
  waterLines: z.array(waterLineSchema),
  nala: nalaSchema.nullable().meta({ description: 'null = this map has no nala.' }),
  raisedRoads: z.array(raisedRoadSchema),
  groundLitter: z
    .record(z.string(), flatGroupsOf(4, 'Flat [x, z, sizeMetres, turnDegrees, ...] list.'))
    .meta({ description: 'Garbage lying on open ground (the dump yards), keyed by kind; drawn like the nala’s litter (street-styles.json → nala → litter).' }),
});

/**
 * The road network: points along the roads people walk or traffic drives on, and the stretches between them.
 * Written to public/chunks/walking-network.json; people and traffic each use the kinds of road meant for them.
 */
export const walkingNetworkSchema = z.strictObject({
  points: flatPoints.meta({ description: 'Flat [x, z, ...] list; a point’s number is its position in this list.' }),
  links: z
    .array(z.number().int().nonnegative())
    .refine((numbers) => numbers.length % 2 === 0, { message: 'Links come in pairs of point numbers' })
    .meta({ description: 'Flat [from, to, ...] list of point numbers joined by a stretch of road.' }),
  linkHalfWidths: z.array(z.number().positive()).meta({ description: 'Half the road width of each link, in the same order as the links.' }),
  linkClearHalfWidths: z
    .array(z.number().nonnegative())
    .meta({ description: 'How far the nearest building wall really is from the middle of each link, never more than its half width. Traffic only drives where this is wide enough for it.' }),
  linkKinds: z.array(roadKind).meta({ description: 'What kind of road each link is, in the same order as the links: it decides who walks or drives there.' }),
});

export type RoadPiece = z.infer<typeof roadPieceSchema>;
export type Building = z.infer<typeof buildingSchema>;
export type ChunkData = z.infer<typeof chunkSchema>;
export type ParkedVehicle = z.infer<typeof parkedVehicleSchema>;
export type RoadDetails = z.infer<typeof roadDetailsSchema>;
export type Area = z.infer<typeof areaSchema>;
export type WaterLine = z.infer<typeof waterLineSchema>;
export type Nala = z.infer<typeof nalaSchema>;
export type RaisedRoad = z.infer<typeof raisedRoadSchema>;
export type MapManifest = z.infer<typeof manifestSchema>;
export type WalkingNetwork = z.infer<typeof walkingNetworkSchema>;
