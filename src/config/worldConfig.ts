// The one place that reads data/config/. Both the game (in the browser) and the map
// tools (in Node) import from here, so every value describing the world comes from
// those JSON files, checked against its schema first.

import * as z from 'zod';
import cameraLookFile from '../../data/config/camera-look.json';
import buildingStylesFile from '../../data/config/building-styles.json';
import characterFile from '../../data/config/character.json';
import cockpitsFile from '../../data/config/cockpits.json';
import drivingFile from '../../data/config/driving.json';
import generationRulesFile from '../../data/config/generation-rules.json';
import landmarksFile from '../../data/config/landmarks.json';
import itemsFile from '../../data/config/items.json';
import mapAreaFile from '../../data/config/map-area.json';
import npcSpawnsFile from '../../data/config/npc-spawns.json';
import npcTypesFile from '../../data/config/npc-types.json';
import palettesFile from '../../data/config/palettes.json';
import placeNamesFile from '../../data/config/place-names.json';
import progressionFile from '../../data/config/progression.json';
import sceneFile from '../../data/config/scene.json';
import skyFile from '../../data/config/sky.json';
import screensFile from '../../data/config/screens.json';
import streetAnimalsFile from '../../data/config/street-animals.json';
import streetStylesFile from '../../data/config/street-styles.json';
import surfacesFile from '../../data/config/surfaces.json';
import touchControlsFile from '../../data/config/touch-controls.json';
import trafficFile from '../../data/config/traffic.json';
import validationRulesFile from '../../data/config/validation-rules.json';
import {
  buildingStylesSchema,
  characterSchema,
  drivingSchema,
  generationRulesSchema,
  mapAreaSchema,
  palettesSchema,
  sceneSchema,
  streetStylesSchema,
  trafficSchema,
  validationRulesSchema,
} from '../schema/configSchemas';
import { cockpitsSchema } from '../schema/cockpitSchema';
import { cameraLookSchema, surfacesSchema } from '../schema/lookSchemas';
import { landmarksSchema } from '../schema/landmarksSchema';
import { placeNamesSchema } from '../schema/placeNamesSchema';
import { screensSchema } from '../schema/screenSchemas';
import { skySchema } from '../schema/skySchemas';
import { touchControlsSchema } from '../schema/touchControlsSchema';
import { itemsSchema, npcSpawnsSchema, npcTypesSchema, progressionSchema, streetAnimalsSchema } from '../schema/storySchemas';

/** Checks a data file against its schema; a mistake stops everything with a readable message. */
export function parseDataFile<Schema extends z.ZodType>(fileName: string, schema: Schema, contents: unknown): z.infer<Schema> {
  const result = schema.safeParse(contents);
  if (!result.success) throw new Error(`${fileName} has mistakes:\n${z.prettifyError(result.error)}`);
  return result.data;
}

export const mapArea = parseDataFile('data/config/map-area.json', mapAreaSchema, mapAreaFile);
export const palettes = parseDataFile('data/config/palettes.json', palettesSchema, palettesFile);
export const surfaces = parseDataFile('data/config/surfaces.json', surfacesSchema, surfacesFile);
export const cameraLook = parseDataFile('data/config/camera-look.json', cameraLookSchema, cameraLookFile);
export const generationRules = parseDataFile('data/config/generation-rules.json', generationRulesSchema, generationRulesFile);
export const buildingStyles = parseDataFile('data/config/building-styles.json', buildingStylesSchema, buildingStylesFile);
export const streetStyles = parseDataFile('data/config/street-styles.json', streetStylesSchema, streetStylesFile);
export const scene = parseDataFile('data/config/scene.json', sceneSchema, sceneFile);
export const sky = parseDataFile('data/config/sky.json', skySchema, skyFile);
export const validationRules = parseDataFile('data/config/validation-rules.json', validationRulesSchema, validationRulesFile);
export const character = parseDataFile('data/config/character.json', characterSchema, characterFile);
export const cockpits = parseDataFile('data/config/cockpits.json', cockpitsSchema, cockpitsFile);
export const driving = parseDataFile('data/config/driving.json', drivingSchema, drivingFile);
export const npcTypes = parseDataFile('data/config/npc-types.json', npcTypesSchema, npcTypesFile);
export const npcSpawns = parseDataFile('data/config/npc-spawns.json', npcSpawnsSchema, npcSpawnsFile);
export const streetAnimals = parseDataFile('data/config/street-animals.json', streetAnimalsSchema, streetAnimalsFile);
export const items = parseDataFile('data/config/items.json', itemsSchema, itemsFile);
export const progression = parseDataFile('data/config/progression.json', progressionSchema, progressionFile);
export const traffic = parseDataFile('data/config/traffic.json', trafficSchema, trafficFile);
export const touchControls = parseDataFile('data/config/touch-controls.json', touchControlsSchema, touchControlsFile);
export const placeNames = parseDataFile('data/config/place-names.json', placeNamesSchema, placeNamesFile);
export const landmarks = parseDataFile('data/config/landmarks.json', landmarksSchema, landmarksFile);
export const screens = parseDataFile('data/config/screens.json', screensSchema, screensFile);

/** How a vehicle drives: the driving.json profile of the kind its model belongs to. */
export function drivingProfileOf(vehicleType: string) {
  const model = streetStyles.vehicles[vehicleType];
  const profile = model && driving.vehicles[model.kind];
  if (!profile) throw new Error(`"${vehicleType}" needs a model in street-styles.json whose kind has a profile in driving.json`);
  return profile;
}

/** One seat of driving.json → vehicles → passengerSeats. */
export type PassengerSeat = NonNullable<(typeof driving.vehicles)[string]['passengerSeats']>[number];

/** Every model of a kind of vehicle ("car" → Swift, Alto…), as [model id, model] pairs. */
export function vehicleModelsOfKind(kind: string) {
  return Object.entries(streetStyles.vehicles).filter(([, model]) => model.kind === kind);
}

/** What a vehicle is called on screen: its model name ("Maruti Swift"), else the name of its kind ("Auto"). */
export function vehicleNameOf(vehicleType: string): string {
  return streetStyles.vehicles[vehicleType]?.name ?? drivingProfileOf(vehicleType).name;
}

/** Fills {placeholders} in on-screen text, e.g. fillIn('Namaste, {name}!', { name: 'Vikas' }). */
export function fillIn(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));
}

/** The hex code ("#a0583f") for a colour name from palettes.json. */
export function colourHex(colourName: string): string {
  const colour = palettes.colours[colourName];
  if (!colour) throw new Error(`Colour "${colourName}" is used but not defined in data/config/palettes.json`);
  return colour.hex;
}
