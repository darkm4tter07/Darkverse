// Downloads the OpenStreetMap data for the map box (data/config/map-area.json) into data/sources/osm/area.json.
// Run it only when you want fresh OSM data; build-map.ts reads the saved file.
//
// Map data © OpenStreetMap contributors, available under the ODbL licence.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { mapArea } from '../src/config/worldConfig';
import { DATA_FILES } from './dataFiles';

const MAP_BOX = mapArea.box;

const OSM_MAP_API = 'https://api.openstreetmap.org/api/0.6/map.json';
const OUTPUT_FILE = DATA_FILES.osm;

const boxParameter = [MAP_BOX.west, MAP_BOX.south, MAP_BOX.east, MAP_BOX.north].join(',');
// The OSM API asks every tool to identify itself.
const response = await fetch(`${OSM_MAP_API}?bbox=${boxParameter}`, {
  headers: { 'User-Agent': 'gali-quest-map-builder/0.1' },
});
if (!response.ok) {
  throw new Error(`OSM download failed: ${response.status} ${await response.text()}`);
}

const osmText = await response.text();
await mkdir(dirname(OUTPUT_FILE), { recursive: true });
await writeFile(OUTPUT_FILE, osmText);
console.log(`Saved ${(osmText.length / 1024).toFixed(0)} KB to ${OUTPUT_FILE}`);
