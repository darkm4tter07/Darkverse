// Downloads what OpenStreetMap knows of the bigger roads, bridges and railways of the city round the detailed map:
// lanes, one-way, ramps, and which bridge passes over which. Overture (download-outer-area.ts) leaves most of that out.
//
//   npm run map:download-outer-roads
//
// About 3 MB. Map data © OpenStreetMap contributors, available under the ODbL licence.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { mapArea } from '../src/config/worldConfig';
import { DATA_FILES } from './dataFiles';

/** A way with its whole line, as Overpass answers "out geom". */
export interface OuterWay {
  id: number;
  nodes: number[];
  geometry: Array<{ lat: number; lon: number }>;
  tags: Record<string, string>;
}

export interface OuterRoadsSource {
  osmDate: string;
  ways: OuterWay[];
}

const OVERPASS_API = 'https://overpass-api.de/api/interpreter';
const { south, west, north, east } = mapArea.outerArea.box;
const query = `[out:json][timeout:120][bbox:${south},${west},${north},${east}];
(
  way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified)(_link)?$"];
  way[highway][layer];
  way[highway][bridge];
  way[highway][tunnel];
  way[railway~"^(rail|subway)$"];
);
out body geom;`;

const response = await fetch(OVERPASS_API, { method: 'POST', body: new URLSearchParams({ data: query }), headers: { 'User-Agent': 'gali-quest-map-builder/0.1' } });
if (!response.ok) throw new Error(`OSM download failed: ${response.status} ${await response.text()}`);
const { osm3s, elements } = (await response.json()) as { osm3s: { timestamp_osm_base: string }; elements: OuterWay[] };
const ways = elements.map(({ id, nodes, geometry, tags }) => ({ id, nodes, geometry, tags }));
const text = JSON.stringify({ osmDate: osm3s.timestamp_osm_base, ways } satisfies OuterRoadsSource);
await mkdir(dirname(DATA_FILES.outerRoads), { recursive: true });
await writeFile(DATA_FILES.outerRoads, text);
console.log(`Saved ${ways.length} ways, ${(text.length / 1e6).toFixed(1)} MB, to ${DATA_FILES.outerRoads}`);
