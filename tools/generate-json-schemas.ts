// Writes a JSON Schema file for every data file, from the zod schemas in src/schema/.
// Each data file points at its schema with "$schema", so editors such as VS Code
// autocomplete field names and underline mistakes while you type.
//
//   npm run schemas        (re-run after changing anything in src/schema/)

import { mkdir, writeFile } from 'node:fs/promises';
import * as z from 'zod';
import {
  buildingStylesSchema,
  characterSchema,
  drivingSchema,
  trafficSchema,
  generationRulesSchema,
  mapAreaSchema,
  palettesSchema,
  sceneSchema,
  streetStylesSchema,
  validationRulesSchema,
} from '../src/schema/configSchemas';
import { areaSurveySchema, measuredRoadPositionsSchema, measuredRoadWidthsSchema, observedRoadWidthsSchema, paintedRoadsSchema, realityBlocksSchema, realityPlacesSchema, realityBuildingsSchema, realityRoadsSchema, realityRoadsideSchema, realityZonesSchema } from '../src/schema/realitySchemas';
import { cockpitsSchema } from '../src/schema/cockpitSchema';
import { cameraLookSchema, surfacesSchema } from '../src/schema/lookSchemas';
import { screensSchema } from '../src/schema/screenSchemas';
import { skySchema } from '../src/schema/skySchemas';
import { famousGroupsSchema, famousPlaceSchema } from '../src/schema/famousPlaceSchema';
import { landmarksSchema } from '../src/schema/landmarksSchema';
import { placeNamesSchema } from '../src/schema/placeNamesSchema';
import { touchControlsSchema } from '../src/schema/touchControlsSchema';
import { itemsSchema, npcSpawnsSchema, npcTypesSchema, progressionSchema, questSchema, streetAnimalsSchema } from '../src/schema/storySchemas';

const SCHEMAS_FOR_FOLDER: Record<string, Record<string, z.ZodType>> = {
  'data/config/schemas': {
    'map-area': mapAreaSchema,
    palettes: palettesSchema,
    surfaces: surfacesSchema,
    'camera-look': cameraLookSchema,
    'generation-rules': generationRulesSchema,
    'building-styles': buildingStylesSchema,
    'street-styles': streetStylesSchema,
    scene: sceneSchema,
    sky: skySchema,
    'validation-rules': validationRulesSchema,
    character: characterSchema,
    cockpits: cockpitsSchema,
    driving: drivingSchema,
    traffic: trafficSchema,
    'npc-types': npcTypesSchema,
    'npc-spawns': npcSpawnsSchema,
    'street-animals': streetAnimalsSchema,
    items: itemsSchema,
    progression: progressionSchema,
    screens: screensSchema,
    'touch-controls': touchControlsSchema,
    'place-names': placeNamesSchema,
    landmarks: landmarksSchema,
  },
  'data/famous/schemas': {
    'famous-place': famousPlaceSchema,
    'famous-groups': famousGroupsSchema,
  },
  'data/reality/schemas': {
    roads: realityRoadsSchema,
    buildings: realityBuildingsSchema,
    blocks: realityBlocksSchema,
    places: realityPlacesSchema,
    zones: realityZonesSchema,
    roadside: realityRoadsideSchema,
    'measured-road-widths': measuredRoadWidthsSchema,
    'measured-road-positions': measuredRoadPositionsSchema,
    'observed-road-widths': observedRoadWidthsSchema,
    'painted-roads': paintedRoadsSchema,
    'area-survey': areaSurveySchema,
  },
  'data/story/schemas': {
    quest: questSchema,
  },
};

for (const [folder, schemas] of Object.entries(SCHEMAS_FOR_FOLDER)) {
  await mkdir(folder, { recursive: true });
  for (const [name, schema] of Object.entries(schemas)) {
    // "input" describes what may be written in the file (optional fields stay optional).
    const jsonSchema = z.toJSONSchema(schema, { io: 'input' });
    await writeFile(`${folder}/${name}.schema.json`, `${JSON.stringify(jsonSchema, null, 2)}\n`);
  }
  console.log(`Wrote ${Object.keys(schemas).length} schemas to ${folder}/`);
}
