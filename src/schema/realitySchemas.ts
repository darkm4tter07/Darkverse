// Schemas for data/reality/: corrections that make specific places match real life.
// Whatever is set here beats both the generation rules and the measured values.

import * as z from 'zod';
import { colourName, latLon, metres, note, positiveMetres, roadKind, schemaPointer, share } from './common';

const evidence = z
  .array(z.string())
  .min(1)
  .meta({ description: 'What this correction is based on: a photo, a measurement, local knowledge. Where and when.' });

export const realityRoadsSchema = z.strictObject({
  $schema: schemaPointer,
  note,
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
  dividers: z
    .array(
      z.strictObject({
        name: z.string(),
        betweenOsmWayIds: z.array(z.number().int()).length(2).meta({ description: 'The two carriageways. The divider runs midway between them.' }),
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
      shopChance: share.optional().meta({ description: 'How likely a house facing this road has a shop on its ground floor.' }),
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
        shopFront: z.boolean().optional(),
      }),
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
        .strictObject({ rowsHeadingDegrees: z.number().meta({ description: 'Compass direction the rows of vehicles (and the sheds over them) run in: 0 = north, 90 = east.' }) })
        .optional()
        .meta({ description: 'Fill the zone with rows of parked vehicles and tin sheds (generation-rules.json → parkingGrounds).' }),
      dumpYard: z.boolean().optional().meta({ description: 'true = cover the zone in garbage (generation-rules.json → dumpYards).' }),
      evidence,
    }),
  ),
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
