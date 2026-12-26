// Checks our data files and the built map, and reports anything wrong.
//
//   npm run map:check        (also runs automatically at the end of npm run map:build)
//
// Errors are our own bugs or broken data, and make the command fail.
// Warnings are problems in the source data (e.g. satellite outlines that overlap each
// other); they're reported but don't fail the build.
// Every threshold comes from data/config/validation-rules.json.

import { readFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import * as z from 'zod';
import { buildingStyles, character, driving, generationRules, items, npcSpawns, npcTypes, palettes, parseDataFile, progression, scene, sky, streetStyles, traffic, validationRules } from '../src/config/worldConfig';
import { chunkSchema, manifestSchema, walkingNetworkSchema, type Building, type ChunkData, type MapManifest } from '../src/schema/mapOutputSchemas';
import { questSchema, type Action, type Condition, type Quest } from '../src/schema/storySchemas';
import { centreOf, distanceToSegment, isConvex, isInsidePolygon, overlapArea, pointsFromFlat, polygonArea, segmentsCross } from '../src/world/geometry';
import { NalaShape } from '../src/world/nalaShape';
import { PEOPLE_FILE } from '../src/player/peopleParts';
import { chunkKeyAt, toLatLon, toWorld, type WorldPoint } from '../src/world/projection';
import { stretchWayId } from '../src/world/stretchIds';
import { DATA_FILES, readJson, readReality } from './dataFiles';

// ---------------------------------------------------------------------------
// Collecting problems
// ---------------------------------------------------------------------------

type Severity = 'error' | 'warning';
interface Problem {
  severity: Severity;
  check: string;
  message: string;
  at?: WorldPoint;
}
const problems: Problem[] = [];

function report(severity: Severity, check: string, message: string, at?: WorldPoint): void {
  problems.push({ severity, check, message, at });
}

/** A link that opens the game looking at this spot from 40 m up. */
function gameLink(point: WorldPoint): string {
  const { lat, lon } = toLatLon(point.x, point.z);
  return `http://localhost:5173/#${lat.toFixed(6)},${lon.toFixed(6)},40`;
}

// ---------------------------------------------------------------------------
// 1. Config files: every colour name used must exist in palettes.json
//    (the files themselves were already schema-checked when worldConfig loaded them)
// ---------------------------------------------------------------------------

/** Finds every string sitting in a field whose name says it holds colours, e.g. "wallColour" or "canopyColours". */
// Vehicle parts may say "body", meaning the vehicle's own colour; that's not a palette name.
const VEHICLE_OWN_COLOUR = 'body';

function collectColourNames(node: unknown, isColourField: boolean, found: Set<string>): void {
  if (typeof node === 'string') {
    if (isColourField && node !== VEHICLE_OWN_COLOUR) found.add(node);
  } else if (Array.isArray(node)) {
    for (const item of node) collectColourNames(item, isColourField, found);
  } else if (node && typeof node === 'object') {
    // In a list of weighted options ({ value, weight, finish… }) only "value" is the colour.
    if (isColourField && 'value' in node) {
      collectColourNames((node as { value: unknown }).value, true, found);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'note' || key === '$schema') continue;
      collectColourNames(value, isColourField || /colours?$/i.test(key), found);
    }
  }
}

const configFiles = {
  'generation-rules.json': generationRules,
  'building-styles.json': buildingStyles,
  'street-styles.json': streetStyles,
  'scene.json': scene,
  'sky.json': sky,
  'character.json': character,
  'driving.json': driving,
  'traffic.json': traffic,
  'npc-types.json': npcTypes,
  'items.json': items,
  'progression.json': progression,
};
for (const [fileName, config] of Object.entries(configFiles)) {
  const colourNames = new Set<string>();
  collectColourNames(config, false, colourNames);
  for (const colourName of colourNames) {
    if (!palettes.colours[colourName]) report('error', 'colour names', `data/config/${fileName} uses colour "${colourName}", which isn't in palettes.json`);
  }
}

// Vehicles are grouped by kind: the rules park kinds, and driving.json says how each kind drives.
const vehicleKindsInUse = new Set(Object.values(streetStyles.vehicles).map((model) => model.kind));
for (const [roadKind, parking] of Object.entries(generationRules.parkedVehicles.byRoadKind)) {
  for (const option of parking?.types ?? []) {
    if (!vehicleKindsInUse.has(option.value)) report('error', 'vehicle types', `generation-rules.json parks "${option.value}" on ${roadKind} roads, but no vehicle in street-styles.json is of that kind`);
  }
}
for (const [type, model] of Object.entries(streetStyles.vehicles)) {
  if (!driving.vehicles[model.kind]) report('error', 'vehicle types', `street-styles.json says "${type}" is a "${model.kind}", but driving.json has no profile saying how to drive one`);
  if (model.body && !streetStyles.vehicleBodies[model.body]) report('error', 'vehicle types', `"${type}" borrows the body "${model.body}", which isn't in street-styles.json → vehicleBodies`);
}
for (const kind of Object.keys(driving.vehicles)) {
  if (!vehicleKindsInUse.has(kind)) report('error', 'vehicle types', `driving.json has a profile for "${kind}", but no vehicle in street-styles.json is of that kind`);
}
if (!streetStyles.vehicles[driving.startingVehicle.type]) report('error', 'vehicle types', `driving.json starts the player next to a "${driving.startingVehicle.type}", which has no model in street-styles.json`);

// Every data file should point at its JSON Schema, or editors can't help while it's edited.
for (const folder of ['data/config', 'data/reality', 'data/story']) {
  for (const fileName of readdirSync(folder).filter((name) => name.endsWith('.json'))) {
    const contents = (await readJson(`${folder}/${fileName}`)) as { $schema?: string };
    if (!contents.$schema) report('warning', 'editor schemas', `${folder}/${fileName} has no "$schema" line, so editors can't autocomplete it`);
    else if (!existsSync(`${folder}/${contents.$schema}`)) report('error', 'editor schemas', `${folder}/${fileName} points at ${contents.$schema}, which doesn't exist; run npm run schemas`);
  }
}

// ---------------------------------------------------------------------------
// 1b. People and stories: the crowd, items and quests point at each other by id
//     (the browser loads data/story/ itself, so the quest files are schema-checked here)
// ---------------------------------------------------------------------------

const bodyTypeIds = new Set(character.options.bodyTypes.map((option) => option.id));
const outfitIds = new Set(character.options.outfits.map((option) => option.id));
if (!outfitIds.has(character.defaults.outfit)) report('error', 'people', `character.json → defaults → outfit "${character.defaults.outfit}" isn't one of its own options`);
// Every outfit must be in the model file, or the game stops when somebody puts it on. A .glb starts with a 20-byte header, then its JSON.
const peopleFile = await readFile(`public/${PEOPLE_FILE}`);
const modelsInFile = new Set((JSON.parse(peopleFile.toString('utf8', 20, 20 + peopleFile.readUInt32LE(12))) as { meshes: Array<{ name: string }> }).meshes.map((mesh) => mesh.name));
for (const outfitId of outfitIds) {
  for (const { model } of character.figure.drawing.levels) if (!modelsInFile.has(`${outfitId}-${model}`)) report('error', 'people', `${PEOPLE_FILE} has no "${outfitId}-${model}"; see tools/models/people-and-animals/README.md`);
}
const hairStyleIds = new Set(character.options.hairStyles.map((option) => option.id));

for (const [typeId, type] of Object.entries(npcTypes.types)) {
  for (const bodyType of type.looks.bodyTypes) if (!bodyTypeIds.has(bodyType)) report('error', 'people', `npc-types.json "${typeId}" uses body type "${bodyType}", which character.json → options doesn't have`);
  for (const { value: outfit } of type.looks.outfits) if (!outfitIds.has(outfit)) report('error', 'people', `npc-types.json "${typeId}" wears "${outfit}", which character.json → options → outfits doesn't have`);
  for (const hairStyle of type.looks.hairStyles) if (!hairStyleIds.has(hairStyle)) report('error', 'people', `npc-types.json "${typeId}" uses hair style "${hairStyle}", which character.json → options doesn't have`);
}
for (const spawn of npcSpawns.spawns) {
  if (!npcTypes.types[spawn.type]) report('error', 'people', `npc-spawns.json spawns "${spawn.type}", which isn't in npc-types.json`);
}
// Traffic points at kinds of vehicle and kinds of people by name.
for (const entry of traffic.fleet) {
  if (!driving.vehicles[entry.kind]) report('error', 'traffic', `traffic.json has "${entry.kind}" in its fleet, but driving.json has no profile for that kind`);
  if (!vehicleKindsInUse.has(entry.kind)) report('error', 'traffic', `traffic.json has "${entry.kind}" in its fleet, but no vehicle in street-styles.json is of that kind`);
}
for (const typeId of [...traffic.fleet.flatMap((entry) => entry.driverTypes), ...traffic.gettingOnAndOff.passengerTypes]) {
  if (!npcTypes.types[typeId]) report('error', 'traffic', `traffic.json uses the person type "${typeId}", which isn't in npc-types.json`);
}
for (const [kind, { count }] of Object.entries(traffic.gettingOnAndOff.passengersByKind)) {
  const seatCount = driving.vehicles[kind]?.passengerSeats?.length ?? 0;
  if (count.max > seatCount) report('error', 'traffic', `traffic.json → gettingOnAndOff puts up to ${count.max} passengers in a "${kind}", but driving.json gives it only ${seatCount} passenger seats`);
  if (count.min > count.max) report('error', 'traffic', `traffic.json → gettingOnAndOff → "${kind}" has min above max`);
}
for (const option of npcSpawns.residents.mix) {
  if (!npcTypes.types[option.value]) report('error', 'people', `npc-spawns.json → residents has "${option.value}", which isn't in npc-types.json`);
}

const quests: Quest[] = [];
for (const fileName of readdirSync('data/story').filter((name) => name.endsWith('.json'))) {
  try {
    const quest = parseDataFile(`data/story/${fileName}`, questSchema, await readJson(`data/story/${fileName}`));
    if (quests.some((other) => other.id === quest.id)) report('error', 'quests', `data/story/${fileName} uses quest id "${quest.id}", which another quest already has`);
    if (`${quest.id}.json` !== fileName) report('warning', 'quests', `data/story/${fileName} has id "${quest.id}"; naming the file after the id makes it easier to find`);
    quests.push(quest);
  } catch (error) {
    report('error', 'quests', (error as Error).message);
  }
}
const questsById = new Map(quests.map((quest) => [quest.id, quest]));

for (const quest of quests) {
  const where = `data/story/${quest.id}.json`;
  const colourNames = new Set<string>();
  collectColourNames(quest.characters, false, colourNames);
  for (const colourName of colourNames) if (!palettes.colours[colourName]) report('error', 'colour names', `${where} uses colour "${colourName}", which isn't in palettes.json`);

  const stepIds = quest.steps.map((step) => step.id);
  if (new Set(stepIds).size !== stepIds.length) report('error', 'quests', `${where} uses the same step id twice`);
  for (const target of [quest.hook.target, ...quest.steps.map((step) => step.target)]) {
    if (!quest.characters[target]) report('error', 'quests', `${where} sends the player to "${target}", who isn't in its characters`);
  }

  // Conditions and actions may point at other quests, steps and items.
  const checkQuestStep = (questId: string, stepId: string | null, context: string) => {
    const other = questsById.get(questId);
    if (!other) report('error', 'quests', `${where} ${context} mentions quest "${questId}", which doesn't exist`);
    else if (stepId !== null && !other.steps.some((step) => step.id === stepId)) report('error', 'quests', `${where} ${context} mentions step "${stepId}", which quest "${questId}" doesn't have`);
  };
  const checkItem = (itemId: string, context: string) => {
    if (!items.items[itemId]) report('error', 'quests', `${where} ${context} mentions item "${itemId}", which isn't in items.json`);
  };
  const checkCondition = (condition: Condition, context: string) => {
    if ('questNotStarted' in condition) checkQuestStep(condition.questNotStarted, null, context);
    if ('questDone' in condition) checkQuestStep(condition.questDone, null, context);
    if ('questAtStep' in condition) checkQuestStep(condition.questAtStep[0], condition.questAtStep[1], context);
    if ('hasItem' in condition) checkItem(condition.hasItem, context);
  };
  const checkAction = (action: Action, context: string) => {
    if ('startQuest' in action) checkQuestStep(action.startQuest, null, context);
    if ('completeQuest' in action) checkQuestStep(action.completeQuest, null, context);
    if ('goToStep' in action) checkQuestStep(action.goToStep[0], action.goToStep[1], context);
    if ('giveItem' in action) checkItem(action.giveItem, context);
    if ('takeItem' in action) checkItem(action.takeItem, context);
  };

  for (const [characterId, questCharacter] of Object.entries(quest.characters)) {
    const context = `character "${characterId}"`;
    if (!bodyTypeIds.has(questCharacter.looks.bodyType)) report('error', 'quests', `${where} ${context} uses body type "${questCharacter.looks.bodyType}", which character.json → options doesn't have`);
    if (!outfitIds.has(questCharacter.looks.outfit)) report('error', 'quests', `${where} ${context} wears "${questCharacter.looks.outfit}", which character.json → options → outfits doesn't have`);
    if (!hairStyleIds.has(questCharacter.looks.hairStyle)) report('error', 'quests', `${where} ${context} uses hair style "${questCharacter.looks.hairStyle}", which character.json → options doesn't have`);
    for (const prop of questCharacter.props) if (!streetStyles.vehicles[prop.vehicle]) report('error', 'quests', `${where} ${context} has a "${prop.vehicle}" prop, which has no model in street-styles.json`);
    for (const conversation of questCharacter.conversations) {
      if (!quest.dialogues[conversation.dialogue]) report('error', 'quests', `${where} ${context} uses dialogue "${conversation.dialogue}", which isn't in its dialogues`);
      for (const condition of conversation.when) checkCondition(condition, context);
    }
    // Without a fallback, talking to them at the wrong moment does nothing at all.
    const last = questCharacter.conversations.at(-1);
    if (last && last.when.length > 0) report('warning', 'quests', `${where} ${context}'s last conversation has conditions; add one without, so they always have something to say`);
  }

  for (const [dialogueId, dialogue] of Object.entries(quest.dialogues)) {
    if (!dialogue.lines[dialogue.start]) report('error', 'quests', `${where} dialogue "${dialogueId}" starts at line "${dialogue.start}", which it doesn't have`);
    for (const [lineId, line] of Object.entries(dialogue.lines)) {
      const context = `dialogue "${dialogueId}" line "${lineId}"`;
      if (!quest.characters[line.speaker]) report('error', 'quests', `${where} ${context} is spoken by "${line.speaker}", who isn't in its characters`);
      for (const choice of line.choices) {
        if (choice.next !== null && !dialogue.lines[choice.next]) report('error', 'quests', `${where} ${context} has a choice going to line "${choice.next}", which the dialogue doesn't have`);
        for (const condition of choice.when) checkCondition(condition, context);
        for (const action of choice.do) checkAction(action, context);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Reality files: the OSM roads they point at must still exist
// ---------------------------------------------------------------------------

const reality = await readReality();
const osm = (await readJson(DATA_FILES.osm)) as { elements: Array<{ type: string; id: number; tags?: Record<string, string> }> };
const osmRoadIds = new Set(osm.elements.filter((element) => element.type === 'way' && element.tags?.highway).map((element) => element.id));
// Roads named in roads.json → added count too: everything else may refer to them.
for (const added of reality.addedRoads) osmRoadIds.add(added.wayId);

for (const split of reality.roadSplits) {
  if (!osmRoadIds.has(split.osmWayId)) report('error', 'reality references', `roads.json → splits "${split.name}" points at OSM way ${split.osmWayId}, which isn't a road in the OSM data (deleted or merged?)`);
  // The part cut off is a road of its own from here on, known by the number the split gives it.
  osmRoadIds.add(split.partAfterGetsWayId);
}
for (const divider of reality.roadDividers) {
  for (const wayId of divider.betweenOsmWayIds) {
    if (!osmRoadIds.has(wayId)) report('error', 'reality references', `roads.json → dividers "${divider.name}" points at OSM way ${wayId}, which isn't a road in the OSM data`);
  }
}
for (const raised of reality.raisedRoads) {
  if (!osmRoadIds.has(raised.osmWayId)) report('error', 'reality references', `roads.json → raised "${raised.name}" points at OSM way ${raised.osmWayId}, which isn't a road in the OSM data`);
}
for (const road of reality.roads) {
  for (const wayId of road.osmWayIds) {
    if (!osmRoadIds.has(wayId)) report('error', 'reality references', `roads.json "${road.name}" points at OSM way ${wayId}, which isn't a road in the OSM data (deleted or merged?)`);
  }
}
for (const correction of reality.buildings) {
  for (const wayId of correction.where.facingRoadWayIds ?? []) {
    if (!osmRoadIds.has(wayId)) report('error', 'reality references', `buildings.json "${correction.name}" points at OSM way ${wayId}, which isn't a road in the OSM data`);
  }
}
// Checked before the stretch ids are added below: the first stretch keeps the OSM id, so adding them first would make a removed road look present.
for (const measured of reality.measuredRoadWidths) {
  if (!osmRoadIds.has(measured.osmWayId)) report('warning', 'reality references', `measured-road-widths.json has OSM way ${measured.osmWayId}, which no longer exists; re-run npm run map:survey`);
}
// The later stretches of a road the builder cut where its width changes have ids of their own.
for (const measured of reality.measuredRoadWidths) {
  (measured.stretches ?? []).forEach((_stretch, stretchNumber) => osmRoadIds.add(stretchWayId(measured.osmWayId, stretchNumber)));
}

// ---------------------------------------------------------------------------
// 3. The built map: every file matches its schema, and the files agree with each other
// ---------------------------------------------------------------------------

function parseOrReport<Schema extends z.ZodType>(fileName: string, schema: Schema, contents: unknown): z.infer<Schema> | null {
  const result = schema.safeParse(contents);
  if (result.success) return result.data;
  report('error', 'map file schema', `${fileName}:\n${z.prettifyError(result.error)}`);
  return null;
}

const folder = DATA_FILES.mapOutputFolder;
if (!existsSync(`${folder}/manifest.json`)) {
  console.error(`No built map in ${folder}/. Run npm run map:build first.`);
  process.exit(1);
}
const manifest: MapManifest | null = parseOrReport('manifest.json', manifestSchema, await readJson(`${folder}/manifest.json`));
// Everything else in the folder is a chunk.
const OTHER_MAP_FILES = ['manifest.json', 'walking-network.json'];
const chunkFiles = readdirSync(folder).filter((fileName) => !OTHER_MAP_FILES.includes(fileName) && fileName.endsWith('.json'));
const chunks: ChunkData[] = [];
for (const fileName of chunkFiles) {
  const chunk = parseOrReport(fileName, chunkSchema, await readJson(`${folder}/${fileName}`));
  if (!chunk) continue;
  if (`${chunk.key}.json` !== fileName) report('error', 'map consistency', `${fileName} says its key is "${chunk.key}"`);
  chunks.push(chunk);
}
if (manifest) {
  const fileKeys = new Set(chunkFiles.map((fileName) => fileName.replace(/\.json$/, '')));
  for (const key of manifest.chunkKeys) if (!fileKeys.has(key)) report('error', 'map consistency', `manifest lists chunk ${key}, but there's no ${key}.json`);
  for (const key of fileKeys) if (!manifest.chunkKeys.includes(key)) report('error', 'map consistency', `${key}.json exists but the manifest doesn't list it, so the game never loads it`);
}

// The walking network: every link must join two points that exist.
if (existsSync(`${folder}/walking-network.json`)) {
  const network = parseOrReport('walking-network.json', walkingNetworkSchema, await readJson(`${folder}/walking-network.json`));
  if (network) {
    const pointCount = network.points.length / 2;
    if (network.links.some((point) => point < 0 || point >= pointCount)) report('error', 'map consistency', 'walking-network.json has a link to a point that doesn\'t exist');
    if (network.linkHalfWidths.length !== network.links.length / 2) report('error', 'map consistency', 'walking-network.json has a different number of links and link widths');
    if (network.linkClearHalfWidths.length !== network.links.length / 2) report('error', 'map consistency', 'walking-network.json has a different number of links and clear widths');
    if (network.linkKinds.length !== network.links.length / 2) report('error', 'map consistency', 'walking-network.json has a different number of links and link kinds');
  }
} else {
  report('error', 'map consistency', 'There is no walking-network.json, so nobody can walk the galis; run npm run map:build');
}

interface PlacedBuilding {
  building: Building;
  outline: WorldPoint[];
  centre: WorldPoint;
  box: { minX: number; maxX: number; minZ: number; maxZ: number };
}
const placed: PlacedBuilding[] = [];
const seenIds = new Set<string>();
for (const chunk of chunks) {
  for (const building of chunk.buildings) {
    if (seenIds.has(building.id)) report('error', 'map consistency', `building id ${building.id} is used twice`);
    seenIds.add(building.id);
    const outline = pointsFromFlat(building.footprint);
    const centre = centreOf(outline);
    if (chunkKeyAt(centre.x, centre.z) !== chunk.key) report('error', 'map consistency', `building ${building.id} is stored in chunk ${chunk.key} but stands in ${chunkKeyAt(centre.x, centre.z)}`, centre);
    const xs = outline.map((point) => point.x);
    const zs = outline.map((point) => point.z);
    placed.push({ building, outline, centre, box: { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) } });
  }
}

// ---------------------------------------------------------------------------
// 4. Geometry: sizes, twisted outlines, overlaps, buildings on roads or in water
// ---------------------------------------------------------------------------

/** Most real outlines come from other people's data; ours are generated or traced by hand. Our bugs are errors, theirs warnings. */
const severityFor = (...buildings: Building[]): Severity => (buildings.some((building) => building.source === 'generated' || building.source === 'traced') ? 'error' : 'warning');

for (const { building, outline, centre } of placed) {
  if (building.frontEdge !== null && building.frontEdge >= outline.length) report('error', 'map consistency', `${building.id} says its front wall starts at corner ${building.frontEdge}, but it has only ${outline.length} corners`, centre);
  const area = polygonArea(outline);
  const { min, max } = validationRules.buildingAreaSquareMetres;
  if (area < min || area > max) report(severityFor(building), 'building size', `${building.id} (${building.source}) is ${area.toFixed(1)} m², outside ${min}–${max} m²`, centre);

  const isTwisted = outline.some((start, first) =>
    outline.some((other, second) => {
      // Edges next to each other share a corner, which isn't a crossing.
      if (Math.abs(first - second) <= 1 || (first === 0 && second === outline.length - 1) || (second === 0 && first === outline.length - 1)) return false;
      return segmentsCross(start, outline[(first + 1) % outline.length], other, outline[(second + 1) % outline.length]);
    }),
  );
  if (isTwisted) report(severityFor(building), 'twisted outline', `${building.id} (${building.source}) has edges that cross each other`, centre);

  if (manifest) {
    const { minX, maxX, minZ, maxZ } = manifest.bounds;
    if (centre.x < minX || centre.x > maxX || centre.z < minZ || centre.z > maxZ) report('error', 'outside map', `${building.id} stands outside the map box`, centre);
  }
}

/** Calls `visit` with points spread over a polygon, one per sample cell, and the area each stands for. */
function forEachSamplePoint(outline: WorldPoint[], box: PlacedBuilding['box'], visit: (point: WorldPoint) => void): void {
  const step = validationRules.sampleCellMetres;
  for (let x = box.minX + step / 2; x < box.maxX; x += step) {
    for (let z = box.minZ + step / 2; z < box.maxZ; z += step) {
      if (isInsidePolygon(x, z, outline)) visit({ x, z });
    }
  }
}
const sampleArea = validationRules.sampleCellMetres ** 2;

// A coarse grid so each building is only compared with its neighbours.
const NEIGHBOUR_CELL_METRES = 25;
const buildingsByCell = new Map<string, number[]>();
placed.forEach(({ box }, index) => {
  for (let column = Math.floor(box.minX / NEIGHBOUR_CELL_METRES); column <= Math.floor(box.maxX / NEIGHBOUR_CELL_METRES); column++) {
    for (let row = Math.floor(box.minZ / NEIGHBOUR_CELL_METRES); row <= Math.floor(box.maxZ / NEIGHBOUR_CELL_METRES); row++) {
      const key = `${column},${row}`;
      if (!buildingsByCell.has(key)) buildingsByCell.set(key, []);
      buildingsByCell.get(key)!.push(index);
    }
  }
});

const comparedPairs = new Set<string>();
for (const indexes of buildingsByCell.values()) {
  for (const first of indexes) {
    for (const second of indexes) {
      if (second <= first || comparedPairs.has(`${first}|${second}`)) continue;
      comparedPairs.add(`${first}|${second}`);
      const a = placed[first];
      const b = placed[second];
      const shared = { minX: Math.max(a.box.minX, b.box.minX), maxX: Math.min(a.box.maxX, b.box.maxX), minZ: Math.max(a.box.minZ, b.box.minZ), maxZ: Math.min(a.box.maxZ, b.box.maxZ) };
      if (shared.minX >= shared.maxX || shared.minZ >= shared.maxZ) continue;
      // Exact when either shape is convex (generated houses always are); sampling only as a fallback,
      // because sampling misjudges thin slivers along shared diagonal walls.
      let sharedArea = 0;
      if (isConvex(b.outline)) sharedArea = overlapArea(a.outline, b.outline);
      else if (isConvex(a.outline)) sharedArea = overlapArea(b.outline, a.outline);
      else {
        forEachSamplePoint(a.outline, shared, (point) => {
          if (isInsidePolygon(point.x, point.z, b.outline)) sharedArea += sampleArea;
        });
      }
      if (sharedArea > validationRules.overlapToleranceSquareMetres) {
        report(severityFor(a.building, b.building), 'buildings overlap', `${a.building.id} (${a.building.source}) and ${b.building.id} (${b.building.source}) overlap by ${sharedArea.toFixed(1)} m²`, a.centre);
      }
    }
  }
}

// Road segments, bucketed the same way.
interface RoadSegment {
  start: WorldPoint;
  end: WorldPoint;
  halfWidth: number;
  osmWayId: number;
}
const segmentsByCell = new Map<string, RoadSegment[]>();
for (const chunk of chunks) {
  for (const road of chunk.roads) {
    const points = pointsFromFlat(road.points);
    for (let index = 0; index < points.length - 1; index++) {
      const segment = { start: points[index], end: points[index + 1], halfWidth: road.widthMetres / 2, osmWayId: road.osmWayId };
      const reach = segment.halfWidth;
      for (let column = Math.floor((Math.min(segment.start.x, segment.end.x) - reach) / NEIGHBOUR_CELL_METRES); column <= Math.floor((Math.max(segment.start.x, segment.end.x) + reach) / NEIGHBOUR_CELL_METRES); column++) {
        for (let row = Math.floor((Math.min(segment.start.z, segment.end.z) - reach) / NEIGHBOUR_CELL_METRES); row <= Math.floor((Math.max(segment.start.z, segment.end.z) + reach) / NEIGHBOUR_CELL_METRES); row++) {
          const key = `${column},${row}`;
          if (!segmentsByCell.has(key)) segmentsByCell.set(key, []);
          segmentsByCell.get(key)!.push(segment);
        }
      }
    }
  }
}

const waterAndParks = (manifest?.areas ?? []).map((area) => ({ kind: area.kind, outline: pointsFromFlat(area.outline) }));

for (const { building, outline, box, centre } of placed) {
  let areaOnRoad = 0;
  const roadsHit = new Set<number>();
  const areaInside: Record<string, number> = {};
  forEachSamplePoint(outline, box, (point) => {
    const nearbySegments = segmentsByCell.get(`${Math.floor(point.x / NEIGHBOUR_CELL_METRES)},${Math.floor(point.z / NEIGHBOUR_CELL_METRES)}`) ?? [];
    const road = nearbySegments.find((segment) => distanceToSegment(point.x, point.z, segment.start, segment.end) < segment.halfWidth - validationRules.roadEdgeToleranceMetres);
    if (road) {
      areaOnRoad += sampleArea;
      roadsHit.add(road.osmWayId);
    }
    for (const area of waterAndParks) {
      if (isInsidePolygon(point.x, point.z, area.outline)) areaInside[area.kind] = (areaInside[area.kind] ?? 0) + sampleArea;
    }
  });
  if (areaOnRoad > validationRules.overlapToleranceSquareMetres) {
    report(severityFor(building), 'building on road', `${building.id} (${building.source}) has ${areaOnRoad.toFixed(1)} m² on OSM road ${[...roadsHit].join(', ')}`, centre);
  }
  for (const [kind, area] of Object.entries(areaInside)) {
    if (area > validationRules.overlapToleranceSquareMetres) report(severityFor(building), `building in ${kind}`, `${building.id} (${building.source}) has ${area.toFixed(1)} m² inside a ${kind} area`, centre);
  }
}

// Street furniture is placed by our builder, so anything standing in a building or the canal is our bug.
const isInABuilding = (point: WorldPoint) => {
  const nearby = buildingsByCell.get(`${Math.floor(point.x / NEIGHBOUR_CELL_METRES)},${Math.floor(point.z / NEIGHBOUR_CELL_METRES)}`) ?? [];
  return nearby.some((index) => isInsidePolygon(point.x, point.z, placed[index].outline));
};
// The nala counts as water here, from wall to wall: nothing of the street belongs down in it.
const nalaShape = manifest?.nala ? new NalaShape(manifest.nala) : null;
const isInWater = (point: WorldPoint) =>
  waterAndParks.some((area) => area.kind === 'water' && isInsidePolygon(point.x, point.z, area.outline)) || (nalaShape?.isInside(point.x, point.z) ?? false);
for (const kind of Object.keys(manifest?.groundLitter ?? {})) {
  if (!streetStyles.nala.litter.kinds[kind]) report('error', 'dump yards', `the map has dump yard litter of kind "${kind}", which has no look in street-styles.json → nala → litter → kinds`);
}
for (const kind of Object.keys(manifest?.nala?.litter ?? {})) {
  if (!streetStyles.nala.litter.kinds[kind]) report('error', 'nala', `the map has nala litter of kind "${kind}", which has no look in street-styles.json → nala → litter → kinds`);
}
for (const kind of streetStyles.nala.litter.solid.kinds) {
  if (!streetStyles.nala.litter.kinds[kind]) report('error', 'street mess', `street-styles.json → nala → litter → solid has "${kind}", which isn't among its kinds`);
}
for (const kind of new Set(chunks.flatMap((chunk) => Object.keys(chunk.streetMess)))) {
  if (!streetStyles.nala.litter.kinds[kind]) report('error', 'street mess', `the map has street mess of kind "${kind}", which has no look in street-styles.json → nala → litter → kinds`);
}
for (const chunk of chunks) {
  for (let index = 0; index < chunk.poles.length; index += 3) {
    const pole = { x: chunk.poles[index], z: chunk.poles[index + 1] };
    if (isInABuilding(pole) || isInWater(pole)) report('error', 'street furniture', `an electric pole stands inside a building or the canal`, pole);
  }
  // Every road detail starts with x, z; the name says how many numbers each one takes.
  const roadDetailLists = [
    { name: 'speed breaker', numbers: chunk.roadDetails.speedBreakers, groupSize: 5 },
    { name: 'sewer cover', numbers: chunk.roadDetails.manholes, groupSize: 3 },
    { name: 'pothole', numbers: chunk.roadDetails.potholes, groupSize: 5 },
    { name: 'drain piece', numbers: chunk.roadDetails.drains, groupSize: 5 },
    { name: 'piece of divider', numbers: chunk.roadDetails.dividers, groupSize: 5 },
  ];
  for (const { name, numbers, groupSize } of roadDetailLists) {
    for (let index = 0; index < numbers.length; index += groupSize) {
      const spot = { x: numbers[index], z: numbers[index + 1] };
      if (isInABuilding(spot) || isInWater(spot)) report('error', 'road details', `a ${name} lies inside a building or the canal`, spot);
    }
  }
  for (const vehicle of chunk.parkedVehicles) {
    if (!streetStyles.vehicles[vehicle.type]) report('error', 'street furniture', `a parked "${vehicle.type}" has no model in street-styles.json`, vehicle);
    else if (isInABuilding(vehicle) || isInWater(vehicle)) report('error', 'street furniture', `a parked ${vehicle.type} stands inside a building or the canal`, vehicle);
  }
}

// Quest characters and their props are placed by hand, so a typo in a coordinate is easy to miss.
for (const quest of quests) {
  for (const [characterId, questCharacter] of Object.entries(quest.characters)) {
    for (const spot of [questCharacter.standAt, ...questCharacter.props.map((prop) => prop.at)]) {
      const point = toWorld(spot.lat, spot.lon);
      if (isInABuilding(point) || isInWater(point)) report('error', 'quests', `data/story/${quest.id}.json "${characterId}" (or their prop) stands inside a building or the canal`, point);
    }
  }
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

const errors = problems.filter((problem) => problem.severity === 'error');
const warnings = problems.filter((problem) => problem.severity === 'warning');
console.log(`Checked ${placed.length} buildings in ${chunks.length} chunks, plus the data files.`);

const checks = [...new Set(problems.map((problem) => `${problem.severity}|${problem.check}`))].sort();
for (const severityAndCheck of checks) {
  const [severity, check] = severityAndCheck.split('|');
  const matching = problems.filter((problem) => problem.severity === severity && problem.check === check);
  console.log(`\n${severity === 'error' ? '✖ ERROR' : '⚠ warning'} · ${check}: ${matching.length}`);
  for (const problem of matching.slice(0, validationRules.examplesPerProblem)) {
    console.log(`  - ${problem.message}${problem.at ? `\n    ${gameLink(problem.at)}` : ''}`);
  }
  if (matching.length > validationRules.examplesPerProblem) console.log(`  … and ${matching.length - validationRules.examplesPerProblem} more`);
}

// How much of the map is known and how much is made up. Not a problem to fix in one go, so it is a score and not a warning.
const buildingsWithCentre = chunks.flatMap((chunk) => chunk.buildings).map((building) => ({ building, centre: centreOf(pointsFromFlat(building.footprint)) }));
const areasScored = [
  ...reality.blocks.map((block) => {
    const outline = block.outline.map(({ lat, lon }) => toWorld(lat, lon));
    return { name: `${block.name}${block.finishedOn ? ` (finished ${block.finishedOn})` : ''}`, inside: buildingsWithCentre.filter(({ centre }) => isInsidePolygon(centre.x, centre.z, outline)) };
  }),
  { name: 'The whole map', inside: buildingsWithCentre },
];
console.log('\nTruth score: how many buildings still have a guessed…');
for (const { name, inside } of areasScored) {
  const guessedCount = (isGuessed: (building: Building) => boolean) => {
    const count = inside.filter(({ building }) => isGuessed(building)).length;
    return `${count} (${Math.round((count / Math.max(1, inside.length)) * 100)}%)`;
  };
  console.log(
    `  ${name}: ${inside.length} buildings · outline ${guessedCount((building) => building.source === 'generated')} · floors ${guessedCount((building) => building.floorsSource === 'guessed')} · ` +
      `looks ${guessedCount((building) => building.looksSource === 'guessed')} · shop or home ${guessedCount((building) => building.useSource === 'guessed')}`,
  );
}

console.log(`\n${errors.length} errors, ${warnings.length} warnings.`);
if (errors.length > 0) process.exit(1);
