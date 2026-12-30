// Downloads what OpenStreetMap knows of the bigger roads, bridges and railways of the city round the detailed map:
// lanes, one-way, ramps, and which bridge passes over which. Overture (download-outer-area.ts) leaves most of that out.
//
//   npm run map:download-outer-roads
//
// About 40 MB for all of Delhi. Map data © OpenStreetMap contributors, available under the ODbL licence.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DATA_FILES } from './dataFiles';
import { readFromOsm } from './overpass';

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

/** What the game has a use for: the rest would double the size of the file. */
const KEPT_TAGS = ['highway', 'railway', 'service', 'bridge', 'tunnel', 'layer', 'oneway', 'junction', 'lanes', 'lanes:forward', 'lanes:backward', 'maxspeed', 'name', 'name:en'];

const { osmDate, elements } = await readFromOsm<OuterWay>(
  `way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified)(_link)?$"];
  way[highway][layer];
  way[highway][bridge];
  way[highway][tunnel];
  way[railway~"^(rail|subway)$"];`,
  'out body geom',
);
const ways = elements.map(({ id, nodes, geometry, tags }) => ({ id, nodes, geometry, tags: Object.fromEntries(Object.entries(tags).filter(([tag]) => KEPT_TAGS.includes(tag))) }));
const text = JSON.stringify({ osmDate, ways } satisfies OuterRoadsSource);
await mkdir(dirname(DATA_FILES.outerRoads), { recursive: true });
await writeFile(DATA_FILES.outerRoads, text);
console.log(`Saved ${ways.length} ways, ${(text.length / 1e6).toFixed(1)} MB, to ${DATA_FILES.outerRoads}`);
