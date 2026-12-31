// Schemas for the files the map builder writes to public/chunks/ and the game reads.
// All positions are world metres from the map centre (see src/world/projection.ts),
// stored as flat [x, z, x, z, ...] lists to keep the files small.

import * as z from 'zod';
import { areaKind, balconyRailing, colourName, entranceKind, factSource, footbridgeDeckKind, handmadeWall, positiveMetres, roadKind, wallFinish } from './common';

const flatPoints = z
  .array(z.number())
  .refine((numbers) => numbers.length % 2 === 0, { message: 'Points come in x, z pairs' });

export const roadPieceSchema = z.strictObject({
  osmWayId: z.number().int().meta({ description: 'The OSM road this piece belongs to; use it in data/reality/roads.json.' }),
  kind: roadKind,
  widthMetres: positiveMetres,
  widthSource: z
    .enum(['reality', 'osm', 'observed', 'estimated', 'measured', 'rule'])
    .meta({ description: 'reality = hand correction, osm = width tag set by an OSM mapper, observed = marked by a person on the satellite picture, measured = from satellite outlines, rule = guessed from the OSM road type.' }),
  points: flatPoints.refine((numbers) => numbers.length >= 4, { message: 'A road piece needs at least 2 points' }),
  name: z.string().optional().meta({ description: 'What people call it (data/reality/places.json); a road without one is only drawn.' }),
  lanes: z.number().int().positive().optional().meta({ description: 'Painted lanes; such a road is drawn as main-road tar whatever its kind.' }),
  isFlyover: z.literal(true).optional().meta({ description: 'It stands on pillars (manifest → flyovers draws it there): the maps show it, the ground does not.' }),
});

export const buildingSchema = z.strictObject({
  id: z.string(),
  // Where the outline came from: an OSM mapper, a machine tracing satellite images
  // (Google / Microsoft, via Overture), a person tracing the roof by hand (buildings.json → traced),
  // or the map builder filling an empty plot.
  source: z.enum(['osm', 'satellite', 'traced', 'generated']),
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
  sideFrontEdge: z.number().int().nonnegative().nullable().default(null).meta({ description: 'For a house on a street corner: the corner where its second road-facing wall starts. null for all others.' }),
  stairRoom: z.boolean(),
  balconies: z.boolean(),
  balconyRailing: balconyRailing.default('bars'),
  builtOutFromFloor: z
    .number()
    .int()
    .positive()
    .nullable()
    .default(null)
    .meta({ description: 'From this floor up (1 = the first above the shops) the house is built out to the edge of its block-wall balconies in bare brick, leaving a deep opening. null = not at all.' }),
  corridorWalls: z.array(z.number().int().nonnegative()).default([]).meta({ description: 'Walls with an open corridor along every floor, as in a school, by the corner they start at (building-styles.json → corridor).' }),
  hiddenWalls: z.array(z.number().int().nonnegative()).default([]).meta({ description: 'Walls right against a neighbour that is at least as tall, by the corner they start at. Nobody can see them, so they are not drawn.' }),
  bareBrickSides: z.boolean().default(false).meta({ description: 'Painted only where it faces a road; the other walls show their bricks.' }),
  laundry: z.boolean(),
  floorAboveStreetMetres: z.number().optional().meta({ description: 'How far its ground floor is above the street in front of it. Left out for a house that faces no road: it stands on the highest ground under it.' }),
  entrance: entranceKind.optional().meta({ description: 'What leads up to it from the street; left out = nothing, there is no room.' }),
  entranceRoomMetres: z.number().nonnegative().optional().meta({ description: 'How far that may come out from the front wall.' }),
  hasNamedBoard: z.literal(true).optional().meta({ description: 'A board with its real name hangs on it (roadside.json → signs), so it gets no made-up one.' }),
  handmadeFronts: z
    .array(handmadeWall.extend({ edge: z.number().int().nonnegative().meta({ description: 'The number of the corner the wall starts at.' }) }))
    .optional()
    .meta({ description: 'Ground floor walls that look exactly as somebody put them in by hand (data/reality/buildings.json).' }),
  railingColour: colourName.optional().meta({ description: 'The bars of its balconies; left out = one of building-styles.json → balcony.' }),
  sideWallColour: colourName.optional().meta({ description: 'The walls that do not face a road, where nobody painted them.' }),
  upperWallColour: colourName.optional().meta({ description: 'The walls from the first floor up, where they are not like the ground floor.' }),
  upperWallFinish: wallFinish.optional(),
  floorHeightMetres: z.number().positive().optional().meta({ description: 'From one floor to the next. Left out = building-styles.json → floorHeightMetres.' }),
  wornShare: z.number().min(0).max(1).optional().meta({ description: 'How much of the plaster has fallen off the front: 0 = none, 1 = everywhere it can.' }),
  doorColour: colourName.optional().meta({ description: 'The front door.' }),
  stoneSlabs: z.boolean().optional().meta({ description: 'A stone step and a stone bench in front of the door.' }),
  // Left out of the map files when guessed, which nearly all still are: it keeps the files small.
  floorsSource: factSource.default('guessed'),
  looksSource: factSource.default('guessed').meta({ description: 'Of the wall and roof colours, balconies and laundry.' }),
  useSource: factSource.default('guessed').meta({ description: 'Of shop or home on the ground floor.' }),
})
  // A corner past the last one would put balconies and wires on a wall that isn't there.
  .refine((building) => building.frontEdge === null || building.frontEdge < building.footprint.length / 2, { message: 'frontEdge is past the last footprint corner' })
  .refine((building) => building.sideFrontEdge === null || building.sideFrontEdge < building.footprint.length / 2, { message: 'sideFrontEdge is past the last footprint corner' });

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
  patches: z
    .record(z.string(), flatGroupsOf(5, 'Flat [x, z, headingDegrees, lengthMetres, widthMetres, ...] list.'))
    .meta({ description: 'Uneven places in the road, keyed by kind (street-styles.json → roadDetails → patches says how each looks and feels).' }),
  dividers: flatGroupsOf(5, 'Straight pieces of a highway’s divider: a kerb with a railing on it. Flat [middleX, middleZ, headingDegrees, lengthMetres, kerbWidthMetres, ...] list.'),
  drains: flatGroupsOf(5, 'Straight pieces of side drain (nala). Flat [middleX, middleZ, headingDegrees, lengthMetres, covered (1 or 0), ...] list.'),
  lowKerbs: flatGroupsOf(5, 'Straight pieces of a divider without a railing, low enough for people to step over. Flat [middleX, middleZ, headingDegrees, lengthMetres, widthMetres, ...] list.'),
  pavements: flatGroupsOf(5, 'Straight pieces of raised pavement. Flat [middleX, middleZ, headingDegrees, lengthMetres, widthMetres, ...] list.'),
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
  rampWalls: flatGroupsOf(4, 'The solid sides of flyover ramps where they are too low to pass under. Flat [middleX, middleZ, headingDegrees, lengthMetres, ...] list.'),
  fences: z
    .record(z.string(), flatGroupsOf(4, 'Straight pieces of fence. Flat [middleX, middleZ, headingDegrees, lengthMetres, ...] list.'))
    .meta({ description: 'Fences and walls from data/reality/roadside.json, keyed by kind (street-styles.json → fences → kinds says how each looks).' }),
  streetMess: z
    .record(z.string(), flatGroupsOf(4, 'Flat [x, z, sizeMetres, turnDegrees, ...] list.'))
    .meta({ description: 'Rubble, broken bricks and slabs lying beside the roads, keyed by kind (street-styles.json → nala → litter → kinds says how each looks). Not solid.' }),
  roadsideThings: z
    .array(z.strictObject({ kind: z.string(), x: z.number(), z: z.number(), headingDegrees: z.number() }))
    .meta({ description: 'Single things from data/reality/roadside.json: a flagpole, a hoarding, a transformer (street-styles.json → roadsideThings → kinds).' }),
  signs: z
    .array(
      z.strictObject({
        lines: z.array(z.string()).min(1),
        x: z.number(),
        z: z.number(),
        headingDegrees: z.number(),
        bottomMetres: z.number(),
        widthMetres: positiveMetres,
        heightMetres: positiveMetres,
        boardColour: z.string(),
        letteringColour: z.string(),
        hasBorder: z.boolean().optional().meta({ description: 'A line in the colour of the letters runs round it.' }),
      }),
    )
    .meta({ description: 'The boards at the mouths of the galis, and boards and writing on walls from data/reality/roadside.json → signs. x and z are the middle of the board, headingDegrees the way the writing faces.' }),
  stillPeople: z
    .array(z.strictObject({ type: z.string(), x: z.number(), z: z.number(), headingDegrees: z.number(), pose: z.enum(['standing', 'sitting']), upMetres: z.number().default(0).meta({ description: 'How far the floor they are on is above the ground: the step of a shop.' }) }))
    .meta({ description: 'People who stay where they are: shopkeepers inside their shops (generation-rules.json → shopkeepers) and people placed by hand (data/reality/roadside.json → people). type is an id from npc-types.json; headingDegrees is the way they face.' }),
});

export const areaSchema = z.strictObject({ kind: areaKind, name: z.string().optional(), outline: flatPoints });

export const regionSchema = z.strictObject({ name: z.string(), town: z.string(), outline: flatPoints });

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
})
  // One group of three depths per centre-line point (each point is two numbers), or the depth lookup reads past the list.
  .refine((nala) => nala.bedDepthsMetres.length === (nala.centreLine.length / 2) * 3, { message: 'bedDepthsMetres needs three depths for every centre-line point' });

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
})
  // One height per centre-line point (each point is two numbers), or the ground height lookup reads past the list.
  .refine((raisedRoad) => raisedRoad.heightsMetres.length === raisedRoad.centreLine.length / 2, { message: 'heightsMetres needs one height for every centre-line point' });

/**
 * How high the land lies, as a net of heights over the map. Read between its points by src/world/raisedGround.ts.
 * Estimated: worked out from radar heights that include the buildings (generation-rules.json → terrain).
 */
export const terrainSchema = z
  .strictObject({
    west: z.number().meta({ description: 'World x of the first column; the next ones follow every stepMetres going east.' }),
    north: z.number().meta({ description: 'World z of the first row; the next ones follow every stepMetres going south.' }),
    stepMetres: positiveMetres,
    columns: z.number().int().min(2),
    rows: z.number().int().min(2),
    heightsMetres: z.array(z.number()).meta({ description: 'Row by row, above or below street level where the player starts, which is 0.' }),
  })
  .refine((terrain) => terrain.heightsMetres.length === terrain.columns * terrain.rows, { message: 'heightsMetres needs one height for every point of the net' });

/** A road on pillars. The ground, and whatever drives there, carries on underneath. */
export const flyoverSchema = z
  .strictObject({
    name: z.string(),
    centreLine: flatPoints.refine((numbers) => numbers.length >= 4, { message: 'A flyover needs at least 2 points' }),
    heightsMetres: z.array(z.number().nonnegative()).meta({ description: 'How far the road stands above the ground at each centre-line point; 0 where a ramp meets the ground.' }),
    halfWidthMetres: positiveMetres,
    lanes: z.number().int().positive().optional().meta({ description: 'Painted lanes; left out = none.' }),
    pillars: flatGroupsOf(3, 'Flat [x, z, headingDegrees, ...] list; the heading is the road’s, and the crossbeam lies across it.'),
    isSingleTrack: z.literal(true).optional().meta({ description: 'Only for railways: one track runs down its middle instead of two beside each other.' }),
  })
  .refine((flyover) => flyover.heightsMetres.length === flyover.centreLine.length / 2, { message: 'heightsMetres needs one height for every centre-line point' });

const footbridgeLine = {
  centreLine: flatPoints.refine((numbers) => numbers.length >= 4, { message: 'A deck or roof needs at least 2 points' }),
  heightsMetres: z.array(z.number().nonnegative()).meta({ description: 'How far it is above the land at each centre-line point; the bank of a raised road does not count as land.' }),
  halfWidthMetres: positiveMetres,
};

/** A bridge for people over a road: decks to walk on, roofs over them, and the steel that carries them. */
export const footbridgeSchema = z.strictObject({
  name: z.string(),
  decks: z.array(z.strictObject({ kind: footbridgeDeckKind, ...footbridgeLine })),
  roofs: z.array(z.strictObject({ over: footbridgeDeckKind, ...footbridgeLine })),
  columns: flatGroupsOf(4, 'Flat [x, z, topAboveGroundMetres, standsOnCementBlock (1 or 0), ...] list.'),
  crossbeams: flatGroupsOf(5, 'Flat [startX, startZ, endX, endZ, aboveGroundMetres, ...] list: from one column of a pair to the other.'),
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
  regions: z.array(regionSchema).meta({ description: 'Named parts of town; where two overlap the first one wins.' }),
  waterLines: z.array(waterLineSchema),
  nala: nalaSchema.nullable().meta({ description: 'null = this map has no nala.' }),
  raisedRoads: z.array(raisedRoadSchema),
  flyovers: z.array(flyoverSchema),
  viaducts: z.array(flyoverSchema).meta({ description: 'Railway lines on pillars, in the same shape as the flyovers. Nothing stands or drives on them.' }),
  footbridges: z.array(footbridgeSchema),
  groundLitter: z
    .record(z.string(), flatGroupsOf(4, 'Flat [x, z, sizeMetres, turnDegrees, ...] list.'))
    .meta({ description: 'Garbage lying on open ground (the dump yards), keyed by kind; drawn like the nala’s litter (street-styles.json → nala → litter).' }),
});

/** Traffic signals that change together, and the ways into their junction (tools/roadControls.ts finds them). */
export const signalJunctionSchema = z.strictObject({
  approaches: z
    .array(
      z.strictObject({
        from: z.number().int().nonnegative(),
        to: z.number().int().nonnegative(),
        stopShortMetres: z.number().nonnegative().meta({ description: 'How far before the point `to` the stop line is; that can be more than this stretch is long.' }),
        phase: z.union([z.literal(0), z.literal(1)]).meta({ description: 'Those with the same number have green at the same time.' }),
        x: z.number(),
        z: z.number(),
        headingDegrees: z.number(),
        halfWidthMetres: positiveMetres,
        isOneWay: z.boolean(),
      }),
    )
    .min(1)
    .meta({ description: 'Each is a stretch of road (two point numbers) at whose end a signal stands; x and z are where its stop line crosses the middle of the road.' }),
});
export const zebrasSchema = flatGroupsOf(4, 'Zebra crossings. Flat [x, z, headingDegrees of the road, half the road’s width, ...] list.');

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
  flyoverLinks: z.array(z.number().int().nonnegative()).meta({ description: 'The numbers of the links that run over a flyover; the rest are on the ground.' }),
  linkKinds: z.array(roadKind).meta({ description: 'What kind of road each link is, in the same order as the links: it decides who walks or drives there.' }),
  oneWayLinks: z.array(z.number().int().nonnegative()).meta({ description: 'The numbers of the links that are driven only from their first point to their second.' }),
  linkSpeedsKmh: z.array(z.number().positive()).meta({ description: 'How fast traffic drives on each link when it is free, in the same order as the links.' }),
  linkLanes: z.array(z.number().int().nonnegative()).meta({ description: 'How many painted lanes each link has, both ways together; 0 = none.' }),
  signals: z.array(signalJunctionSchema),
  zebras: zebrasSchema,
});

export type RoadPiece = z.infer<typeof roadPieceSchema>;
export type Building = z.infer<typeof buildingSchema>;
export type ChunkData = z.infer<typeof chunkSchema>;
export type ParkedVehicle = z.infer<typeof parkedVehicleSchema>;
export type RoadDetails = z.infer<typeof roadDetailsSchema>;
export type Area = z.infer<typeof areaSchema>;
export type Region = z.infer<typeof regionSchema>;
export type WaterLine = z.infer<typeof waterLineSchema>;
export type Nala = z.infer<typeof nalaSchema>;
export type RaisedRoad = z.infer<typeof raisedRoadSchema>;
export type Terrain = z.infer<typeof terrainSchema>;
export type Flyover = z.infer<typeof flyoverSchema>;
export type Footbridge = z.infer<typeof footbridgeSchema>;
export type MapManifest = z.infer<typeof manifestSchema>;
export type SignalJunction = z.infer<typeof signalJunctionSchema>;
export type SignalApproach = SignalJunction['approaches'][number];
export type WalkingNetwork = z.infer<typeof walkingNetworkSchema>;
