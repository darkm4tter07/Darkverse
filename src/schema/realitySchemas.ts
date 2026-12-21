// Schemas for data/reality/: corrections that make specific places match real life.
// Whatever is set here beats both the generation rules and the measured values.

import * as z from 'zod';
import { colourName, latLon, note, positiveMetres, roadKind, schemaPointer, share } from './common';

const evidence = z
  .array(z.string())
  .min(1)
  .meta({ description: 'What this correction is based on: a photo, a measurement, local knowledge. Where and when.' });

export const realityRoadsSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  roads: z.array(
    z.strictObject({
      name: z.string(),
      osmWayIds: z.array(z.number().int()).min(1),
      widthMetres: positiveMetres.optional(),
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
