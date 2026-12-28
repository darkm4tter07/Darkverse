// Schemas for data/reality/: corrections that make specific places match real life.
// Whatever is set here beats both the generation rules and the measured values.

import * as z from 'zod';
import { balconyRailing, colourName, entranceKind, factSource, footbridgeDeckKind, handmadeWall, latLon, metres, note, positiveMetres, range, roadKind, schemaPointer, share, wallFinish, weighted } from './common';

const evidence = z
  .array(z.string())
  .min(1)
  .meta({ description: 'What this correction is based on: a photo, a measurement, local knowledge. Where and when.' });

const footbridgePath = z
  .array(z.strictObject({ ...latLon.shape, heightMetres: metres }))
  .min(2)
  .meta({ description: 'From point to point down its middle; heightMetres is above the ground under it.' });

export const realityRoadsSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  added: z
    .array(
      z.strictObject({
        name: z.string(),
        wayId: z.number().int().positive().max(999).meta({ description: 'The number this road is known by everywhere, in place of an OSM id. Real OSM ids here have nine digits, so a small one never clashes.' }),
        highway: z.string().meta({ description: 'What OSM would tag it: one of generation-rules.json → roadTypes. It gives the road its kind, and its width where there is no paint.' }),
        line: z.array(latLon).min(2).meta({ description: 'Roughly where it runs. The builder then moves it onto the paint in painted-roads.json and takes its width from there.' }),
        joinLaneEndsWithinMetres: metres.meta({ description: 'A lane that stops this close to it, with nothing else at that end, is lengthened to meet it. A road that crosses it is always joined to it.' }),
        evidence,
      }),
    )
    .optional()
    .meta({ description: 'Roads OSM does not have. Each is named here on purpose: paint with no road near it never becomes a road by itself.' }),
  splits: z
    .array(
      z.strictObject({
        name: z.string(),
        osmWayId: z.number().int(),
        at: latLon.meta({ description: 'Where to cut: the point of the OSM way nearest to this. It can’t be either end.' }),
        partAfterGetsWayId: z
          .number()
          .int()
          .negative()
          .meta({ description: 'The part from the way’s first point up to the cut keeps the OSM id. The part after it is known by this number everywhere (in roads below too); negative, so it can never clash with a real OSM id.' }),
        evidence,
      }),
    )
    .optional()
    .meta({ description: 'OSM ways to cut in two, for when one way is really two different roads.' }),
  bends: z
    .array(
      z.strictObject({
        name: z.string(),
        osmWayId: z.number().int(),
        afterOsmNodeId: z.number().int().meta({ description: 'The point of the OSM way after which the new points come. The one that follows it stays where it is.' }),
        points: z.array(latLon).min(1),
        evidence,
      }),
    )
    .optional()
    .meta({ description: 'Points added to an OSM way, where the road does not run straight from one of its points to the next. Both maps follow them.' }),
  dividers: z
    .array(
      z.strictObject({
        name: z.string(),
        betweenOsmWayIds: z.array(z.number().int()).length(2).meta({ description: 'The two carriageways. The divider runs midway between them.' }),
        withRailing: z.boolean().optional().meta({ description: 'false = only a low kerb that people step over and vehicles do not. Left out = a higher one with a railing.' }),
        openings: z
          .array(z.strictObject({ at: latLon, lengthMetres: positiveMetres }))
          .optional()
          .meta({ description: 'Places where the divider is broken for U-turns: the middle of the opening and how long it is. Where a road crosses, it is left open by itself, but only as wide as that road.' }),
        evidence,
      }),
    )
    .optional()
    .meta({ description: 'Pairs of roads with a kerb and railing down the middle between them. Its sizes are in generation-rules.json → roadDetails → dividers.' }),
  raised: z
    .array(
      z.strictObject({
        name: z.string(),
        osmWayId: z.number().int(),
        heightMetres: positiveMetres.meta({ description: 'How far above street level the road stands along its level part.' }),
        climbFromStart: z
          .strictObject({ beginsAfterMetres: metres, lengthMetres: positiveMetres })
          .meta({ description: 'The road stays at street level for beginsAfterMetres from the way’s first point, then climbs to its full height over lengthMetres.' }),
        dropBeforeEnd: z
          .strictObject({ endsBeforeEndMetres: metres, lengthMetres: positiveMetres })
          .meta({ description: 'The road comes back down over lengthMetres and is at street level again endsBeforeEndMetres before the way’s last point.' }),
        evidence,
      }),
    )
    .optional()
    .meta({ description: 'Roads that stand higher than the ground around them. How their banks slope is in generation-rules.json → raisedRoads.' }),
  flyovers: z
    .array(
      z.strictObject({
        name: z.string(),
        osmWayId: z.number().int(),
        heightMetres: positiveMetres.meta({ description: 'How far the road stands above the ground under it, along its level part.' }),
        heightSource: factSource,
        rampUpMetres: metres.meta({ description: 'It climbs from the ground over this length from the way’s first point. 0 = it is already up there: it carries on from another flyover, or from outside the map.' }),
        rampDownMetres: metres.meta({ description: 'The same at the way’s last point: how long it takes to come down to the ground.' }),
        evidence,
      }),
    )
    .optional()
    .meta({ description: 'Roads on pillars, with room for traffic underneath. Pillars and samples: generation-rules.json → flyovers.' }),
  viaducts: z
    .array(
      z.strictObject({
        name: z.string(),
        osmWayIds: z.array(z.number().int()).min(1).max(2).meta({ description: 'The track, or the two tracks that share one viaduct.' }),
        heightMetres: positiveMetres.meta({ description: 'How far the tracks are above the ground.' }),
        widthMetres: positiveMetres,
        heightSource: factSource,
        evidence,
      }),
    )
    .optional()
    .meta({ description: 'Railway lines on pillars: the metro. Only to look at, nobody gets up there.' }),
  footbridges: z
    .array(
      z.strictObject({
        name: z.string(),
        heightSource: factSource,
        decks: z
          .array(z.strictObject({ what: z.string(), kind: footbridgeDeckKind, widthMetres: positiveMetres, path: footbridgePath }))
          .min(1)
          .meta({ description: 'Everything people walk on. One deck may pass over another, never over itself: a folded ramp is one deck per run and one per turn.' }),
        roofs: z.array(z.strictObject({ what: z.string(), over: footbridgeDeckKind, widthMetres: positiveMetres, path: footbridgePath })),
        evidence,
      }),
    )
    .optional()
    .meta({ description: 'Bridges for people over a road. The player can walk up and across. Columns: generation-rules.json → footbridges.' }),
  leftOut: z
    .array(
      z.strictObject({
        name: z.string(),
        osmWayIds: z.array(z.number().int()).min(1),
        onlyUpTo: latLon.optional().meta({ description: 'Leave out only the part from the way’s first point up to its point nearest to this; the rest stays.' }),
        evidence,
      }),
    )
    .optional()
    .meta({ description: 'Roads OSM has that are not there, or that added has in a better place.' }),
  pointsLeftOut: z
    .array(z.strictObject({ name: z.string(), osmNodeIds: z.array(z.number().int()).min(1), evidence }))
    .optional()
    .meta({ description: 'Traffic signals and crossings OSM has that are not there.' }),
  roads: z.array(
    z.strictObject({
      name: z.string(),
      osmWayIds: z.array(z.number().int()).min(1),
      widthMetres: positiveMetres.optional(),
      shiftLeftMetres: z
        .number()
        .optional()
        .meta({ description: 'Moves the road sideways off the line OSM drew: this far to the left of the direction OSM drew it in (negative = to the right). For a one-way road, which keeps left here, left is away from the divider.' }),
      kind: roadKind.optional(),
      lanes: z.number().int().min(0).max(6).optional().meta({ description: 'How many lanes are painted on it. Given = drawn as grey tar like a main road, whatever its kind, with lines between the lanes and along both edges. 0 = no lines at all, although generation-rules.json → paintedLanes would paint some.' }),
      withPoles: z.boolean().optional().meta({ description: 'true = electric poles along this road although its kind has none (generation-rules.json → poles → onRoadKinds).' }),
      pavementOn: z.enum(['left', 'right', 'both', 'none']).optional().meta({ description: 'A raised pavement along this road too, on this side of the direction OSM drew it in. Main roads have one on both sides without this.' }),
      shopChance: share.optional().meta({ description: 'How likely a house facing this road has a shop on its ground floor.' }),
      parkedVehicleGapMetres: range
        .optional()
        .meta({ description: 'How far apart vehicles stand parked along this road, in place of the usual gap for its kind (generation-rules.json → parkedVehicles). A big gap = a nearly clear road.' }),
      parkedVehicleTypes: z.array(weighted(z.string())).min(1).optional().meta({ description: 'The kinds of vehicle that stand along this road, in place of the usual mix for its kind.' }),
      parkedVehiclesOn: z.enum(['left', 'right']).optional().meta({ description: 'They stand on this side only, seen in the direction OSM drew the road in. Left out = on both.' }),
      poles: z
        .strictObject({ on: z.enum(['left', 'right']), pastRoadEdgeMetres: metres })
        .optional()
        .meta({ description: 'Which side its electric poles stand on, seen in the direction OSM drew the road in, and how far past its edge: for a road with a kerb on one side and a grill on the other.' }),
      yardMetres: positiveMetres.optional().meta({ description: 'Open ground between this road and the first houses, on top of the usual gap: the messy yard before a row of huts.' }),
      clearBuildingsStandingOnRoad: z
        .boolean()
        .optional()
        .meta({ description: 'Drop real (OSM or satellite-traced) buildings standing on this road; how much counts is in generation-rules.json → clearedRoads.' }),
      evidence,
    }),
  ),
});

export const realityBuildingsSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  traced: z
    .array(
      z.strictObject({
        name: z.string(),
        buildingId: z.string().regex(/^(overture-|osm-|traced-)/).meta({ description: 'The building whose outline this replaces, or a new name that starts with "traced-" for a roof no open source has.' }),
        outline: z.array(latLon).min(3).meta({ description: 'The corners of the roof, going round it. Where there is a corridor: the corners of the rooms behind it.' }),
        corridorWalls: z.array(z.number().int().nonnegative()).optional().meta({ description: 'Walls with an open corridor in front on every floor: the number of the corner each starts at, counting from 0.' }),
        evidence,
      }),
    )
    .optional()
    .meta({ description: 'Roofs outlined by hand on the satellite picture, where the open outlines are missing or in the wrong place.' }),
  buildings: z.array(
    z.strictObject({
      name: z.string(),
      where: z
        .strictObject({
          buildingIds: z.array(z.string()).optional(),
          facingRoadWayIds: z.array(z.number().int()).optional().meta({ description: 'Every building whose outline touches one of these OSM roads.' }),
        })
        .refine((where) => (where.buildingIds?.length ?? 0) + (where.facingRoadWayIds?.length ?? 0) > 0, { message: 'Say which buildings: buildingIds or facingRoadWayIds' }),
      set: z.strictObject({
        floors: z.number().int().positive().optional(),
        wallColour: colourName.optional(),
        roofColour: colourName.optional(),
        balconies: z.boolean().optional(),
        balconyRailing: balconyRailing.optional(),
        railingColour: colourName.optional(),
        bareBrickSides: z.boolean().optional(),
        builtOutFromFloor: z.number().int().positive().optional(),
        wallFinish: wallFinish.optional().meta({ description: 'Left out = the usual one for this colour (generation-rules.json → buildings → wallColours), or plaster.' }),
        upperWallColour: colourName.optional().meta({ description: 'The walls from the first floor up, where they are not like the ground floor.' }),
        floorHeightMetres: z.number().min(2).max(4.5).optional().meta({ description: 'From one floor to the next, for a house that is lower or higher than usual.' }),
        wornShare: share.optional().meta({ description: 'How much of the plaster has fallen off the front, showing cement and bricks: 0 = none, 1 = everywhere it can. Such a house gets no fresh painted bands.' }),
        doorColour: colourName.optional().meta({ description: 'The front door.' }),
        stoneSlabs: z.boolean().optional().meta({ description: 'A stone step and a stone bench in front of the door.' }),
        shopFront: z.boolean().optional(),
        plinthMetres: metres.optional().meta({ description: 'How far the ground floor is above the street. Lowered by the builder where there is no room for that many steps.' }),
        entrance: entranceKind.optional(),
        handmadeFronts: z.array(handmadeWall.extend({ facesDegrees: z.number().min(0).max(360).meta({ description: 'The longest wall that faces about this way: 0 = north, 90 = east.' }) })).optional().meta({ description: 'Ground floor walls exactly as the real house has them. They reach from the street up to the first floor: plinthMetres + floorHeightMetres. shopFront should then be false, or the builder puts a shopkeeper of its own there.' }),
        frontFacesDegrees: z.number().min(0).max(360).optional().meta({ description: 'Its front is the longest wall that faces about this way (0 = north, 90 = east). For a building too far from any road for the builder to tell.' }),
      }),
      sources: z
        .strictObject({ floors: factSource.optional(), looks: factSource.optional(), use: factSource.optional() })
        .meta({ description: 'Where each fact in set comes from: floors, looks (the colours, balconies and bare brick), use (shop or home).' }),
      evidence,
    })
      .refine((correction) => (correction.set.floors === undefined) === (correction.sources.floors === undefined), { message: 'sources.floors goes with set.floors' })
      .refine(({ set, sources }) => [set.wallColour, set.roofColour, set.balconies, set.balconyRailing, set.bareBrickSides, set.builtOutFromFloor, set.wallFinish, set.upperWallColour, set.floorHeightMetres, set.wornShare, set.doorColour, set.stoneSlabs, set.plinthMetres, set.entrance].every((look) => look === undefined) === (sources.looks === undefined), {
        message: 'sources.looks goes with set.wallColour, roofColour, balconies, balconyRailing, bareBrickSides, builtOutFromFloor, wallFinish, upperWallColour, floorHeightMetres, wornShare, doorColour, stoneSlabs, plinthMetres or entrance',
      })
      .refine((correction) => (correction.set.shopFront === undefined) === (correction.sources.use === undefined), { message: 'sources.use goes with set.shopFront' }),
  ),
});

export const realityBlocksSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  blocks: z.array(
    z.strictObject({
      name: z.string(),
      outline: z.array(latLon).min(3),
      finishedOn: z.iso.date().nullable().meta({ description: 'The day the block was finished, e.g. 2026-12-31; null while it is being worked on. In a finished block the map builder may not invent a house.' }),
      evidence,
    }),
  ),
});

export const realityPlacesSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  galiName: z.string().includes('{number}').meta({ description: 'What a numbered gali is called; {number} is filled in.' }),
  galiRowMetres: positiveMetres.meta({ description: 'Galis whose middles are this close, north to south, count as one row, numbered from west to east.' }),
  regions: z
    .array(
      z.strictObject({
        name: z.string().min(1),
        town: z.string().min(1).meta({ description: 'What it is a part of; shown after its name.' }),
        outline: z.array(latLon).min(3),
        evidence,
      }),
    )
    .min(1),
  roads: z.array(
    z.strictObject({
      name: z.string().min(1),
      osmWayIds: z.array(z.number().int()).min(1),
      evidence,
    }),
  ),
  galis: z.array(
    z.strictObject({
      number: z.string().min(1).meta({ description: 'The real number, e.g. "19" or "26A".' }),
      osmWayIds: z.array(z.number().int()).min(1),
      evidence,
    }),
  ),
});

export const realityZonesSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  zones: z.array(
    z.strictObject({
      name: z.string(),
      outline: z.array(latLon).min(3),
      noGeneratedHouses: z.boolean().meta({ description: 'No generated houses inside. Real (OSM and satellite-traced) buildings stay.' }),
      noTrees: z.boolean().meta({ description: 'No trees inside.' }),
      dropRealBuildingsSmallerThanSquareMetres: z
        .number()
        .positive()
        .optional()
        .meta({ description: 'Real (OSM and satellite-traced) buildings inside with a smaller footprint than this are left out of the map.' }),
      parkingGround: z
        .strictObject({
          rowsHeadingDegrees: z.number().meta({ description: 'Compass direction the rows of vehicles (and the sheds over them) run in: 0 = north, 90 = east.' }),
          rowGapMetres: positiveMetres
            .optional()
            .meta({ description: 'From the middle of one row to the middle of the next, here. The first row stands half of this in from the zone’s edge, so on a narrow verge set it to the verge’s width for one row down its middle. Left out = the usual gap (generation-rules.json → parkingGrounds → rowGapMetres).' }),
          types: z
            .array(weighted(z.string()))
            .min(1)
            .optional()
            .meta({ description: 'The kinds of vehicle that stand here (a kind from street-styles.json → vehicles), in place of the usual mix (generation-rules.json → parkingGrounds → types).' }),
          withoutSheds: z.boolean().optional().meta({ description: 'true = vehicles only, no tin sheds (a taxi stand on a road verge). Left out = sheds as usual.' }),
          filledShare: share.optional().meta({ description: 'How many of the bays have a vehicle in them here. Left out = the usual share (generation-rules.json → parkingGrounds → filledShare).' }),
        })
        .optional()
        .meta({ description: 'Fill the zone with rows of parked vehicles and tin sheds (generation-rules.json → parkingGrounds).' }),
      ground: z.enum(['park', 'paved', 'cement']).optional().meta({ description: 'What the ground is here, if not bare earth: park = grass, paved = a hard surface like a road (a toll plaza), cement = a plain cement floor (a school yard).' }),
      dumpYard: z.boolean().optional().meta({ description: 'true = cover the zone in garbage (generation-rules.json → dumpYards).' }),
      evidence,
    }),
  ),
});

/** What stands beside particular roads and grounds: fences and walls, rows of trees, and single things like a flagpole. */
export const realityRoadsideSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  fences: z.array(
    z.strictObject({
      name: z.string(),
      kind: z.string().min(1).meta({ description: 'A kind from data/config/street-styles.json → fences → kinds, which says how it looks.' }),
      line: z.array(latLon).min(2).meta({ description: 'The fence runs from point to point. Leave a gate out by ending one fence and starting another. Where a road crosses the line the builder leaves a gap by itself.' }),
      evidence,
    }),
  ),
  treeRows: z.array(
    z.strictObject({
      name: z.string(),
      line: z.array(latLon).min(2),
      gapMetres: range.meta({ description: 'How far apart the trees stand along the line.' }),
      evidence,
    }),
  ),
  things: z.array(
    z.strictObject({
      name: z.string(),
      kind: z.string().min(1).meta({ description: 'A kind from data/config/street-styles.json → roadsideThings → kinds, which says what it is made of.' }),
      at: latLon,
      headingDegrees: z.number().meta({ description: 'Compass direction its long side runs in (for a hoarding: the way its board runs): 0 = north, 90 = east.' }),
      evidence,
    }),
  ),
  heaps: z
    .array(z.strictObject({ name: z.string(), kind: z.string().meta({ description: 'A kind from data/config/street-styles.json → nala → litter → kinds.' }), at: latLon, sizeMetres: positiveMetres, turnDegrees: z.number().default(0), evidence }))
    .optional()
    .meta({ description: 'Heaps of sand, gravel or rubble at a certain spot.' }),
  signs: z
    .array(
      z.strictObject({
        name: z.string(),
        lines: z.array(z.string().min(1)).min(1).meta({ description: 'What is written on it, line by line. Only what a business or an office put up for all to read: no phone numbers, no private people.' }),
        at: latLon.meta({ description: 'The middle of the board.' }),
        headingDegrees: z.number().meta({ description: 'Compass direction the writing faces: 0 = north, 90 = east.' }),
        bottomMetres: metres.meta({ description: 'How high its lower edge is above the ground.' }),
        widthMetres: positiveMetres,
        heightMetres: positiveMetres,
        boardColour: colourName,
        letteringColour: colourName,
        evidence,
      }),
    )
    .optional()
    .meta({ description: 'Boards and writing on walls. How they are painted is in data/config/street-styles.json → signs.' }),
  people: z
    .array(
      z.strictObject({
        name: z.string(),
        type: z.string().min(1).meta({ description: 'Who it is: an id from data/config/npc-types.json (uncle, aunty, …).' }),
        at: latLon,
        headingDegrees: z.number().meta({ description: 'Compass direction the person faces: 0 = north, 90 = east.' }),
        pose: z.enum(['standing', 'sitting']).meta({ description: 'sitting = on a stool (street-styles.json → stillPeople).' }),
        evidence,
      }),
    )
    .optional()
    .meta({ description: 'People who stay where they are, placed by hand: a vendor standing by a thela, someone sitting at a stall. They do not walk.' }),
});

/** Written by tools/measure-road-widths.ts, not by hand. Hand corrections in roads.json win over these. */
export const measuredRoadWidthsSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  measuredAt: z.string(),
  roads: z.array(
    z.strictObject({
      osmWayId: z.number().int(),
      widthMetres: positiveMetres,
      samples: z.number().int().positive(),
      stretches: z
        .array(z.strictObject({ fromMetres: metres.meta({ description: 'Where the stretch begins, measured along the road from its first point.' }), widthMetres: positiveMetres }))
        .min(2)
        .optional()
        .meta({ description: 'Only for a road whose width changes along its length: its stretches in order, the first one from 0. The map builder cuts the road there.' }),
    }),
  ),
});

/** Road widths a person marked on the satellite picture in the 2D layout view. Saved by that view; hand edits are fine too. */
export const observedRoadWidthsSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  spots: z.array(
    latLon
      .extend({ widthMetres: positiveMetres.meta({ description: 'How wide the road is at this spot, edge to edge.' }) })
      .meta({ description: 'One place where a road was marked: lat and lon are the middle of the road there.' }),
  ),
});

/** Road surface a person painted over the satellite picture in the 2D layout view. Saved by that view. */
export const paintedRoadsSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  strokes: z.array(
    z.strictObject({
      tool: z.enum(['marker', 'eraser']).meta({ description: 'marker lays paint down; eraser rubs out whatever paint is under it.' }),
      widthMetres: positiveMetres.meta({ description: 'How wide the round brush was, on the ground.' }),
      isEstimated: z.literal(true).optional().meta({ description: 'Set when trees or shadow hid the road’s edges, so the width is a judgement. Left out = the edges could be seen.' }),
      line: z
        .array(z.number())
        .min(2)
        .refine((numbers) => numbers.length % 2 === 0, { message: 'Points come in lat, lon pairs' })
        .meta({ description: 'The path of the brush: lat, lon, lat, lon… One pair is a single dab.' }),
    }),
  ),
});

/** Written by tools/survey-area.ts, not by hand: OSM road points moved to the middle of the gap between the houses. */
export const measuredRoadPositionsSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  measuredAt: z.string(),
  points: z.array(
    z.strictObject({
      osmNodeId: z.number().int(),
      eastMetres: z.number().meta({ description: 'How far the point moves east; negative is west.' }),
      southMetres: z.number().meta({ description: 'How far the point moves south; negative is north.' }),
    }),
  ),
});

/** Spread of a measured value: the middle value and the range most of them fall in. */
const spread = z.strictObject({ count: z.number().int(), p10: z.number(), p25: z.number(), median: z.number(), p75: z.number(), p90: z.number() });

/** Written by tools/survey-area.ts: what the satellite-traced buildings in the focus area really measure. */
export const areaSurveySchema = z.strictObject({
  $schema: schemaPointer,
  note,
  surveyedAt: z.string(),
  area: z.strictObject({ south: z.number(), west: z.number(), north: z.number(), east: z.number() }),
  buildingsSurveyed: z.number().int(),
  frontageMetres: spread.meta({ description: 'Short side of each building, which faces the gali in this colony.' }),
  depthMetres: spread.meta({ description: 'Long side of each building.' }),
  footprintSquareMetres: spread,
  gapToNeighbourMetres: spread.meta({ description: 'Distance to the nearest other building. 0 means walls touch.' }),
  shareAttached: z.number().meta({ description: 'Share of buildings whose walls touch a neighbour (gap under 0.5 m).' }),
  roadWidthsMetres: z.record(z.string(), spread).meta({ description: 'Measured road widths in the area, by road kind.' }),
});

export type AreaSurvey = z.infer<typeof areaSurveySchema>;
export type RealityRoads = z.infer<typeof realityRoadsSchema>;
export type RealityBuildings = z.infer<typeof realityBuildingsSchema>;
export type RealityZones = z.infer<typeof realityZonesSchema>;
export type MeasuredRoadWidths = z.infer<typeof measuredRoadWidthsSchema>;
export type MeasuredRoadPositions = z.infer<typeof measuredRoadPositionsSchema>;
/** data/sources/terrain/terrain.json, written by tools/download-terrain.ts: radar heights above sea level, roofs and treetops included. */
export const terrainSourceSchema = z
  .strictObject({
    source: z.string(),
    west: z.number(),
    north: z.number(),
    degreesPerColumn: z.number().positive(),
    degreesPerRow: z.number().positive(),
    columns: z.number().int().positive(),
    rows: z.number().int().positive(),
    heightsMetres: z.array(z.number()).meta({ description: 'Row by row from the north-west corner.' }),
  })
  .refine((terrain) => terrain.heightsMetres.length === terrain.columns * terrain.rows, { message: 'heightsMetres needs one height for every square' });

export type ObservedRoadWidths = z.infer<typeof observedRoadWidthsSchema>;
export type PaintedRoads = z.infer<typeof paintedRoadsSchema>;
