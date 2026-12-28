// Downloads the single things OpenStreetMap knows on and beside the roads of the whole city: traffic signals,
// zebra crossings, bus stops, speed breakers and petrol pumps.
//
//   npm run map:download-road-points
//
// Well under 1 MB. Map data © OpenStreetMap contributors, available under the ODbL licence.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { mapArea } from '../src/config/worldConfig';
import { DATA_FILES } from './dataFiles';

/** One such thing. Its id is also the id of the road's point it is on, if it is on one. */
export interface RoadPoint {
  id: number;
  lat: number;
  lon: number;
  tags: Record<string, string>;
}

export interface RoadPointsSource {
  osmDate: string;
  points: RoadPoint[];
}

const OVERPASS_API = 'https://overpass-api.de/api/interpreter';
const { south, west, north, east } = mapArea.outerArea.box;
const query = `[out:json][timeout:120][bbox:${south},${west},${north},${east}];
(
  node[highway~"^(traffic_signals|crossing|bus_stop)$"];
  node[traffic_calming];
  node[amenity=fuel];
);
out body;`;
/** What the game has a use for; names of people who drew the map are not among it. */
const KEPT_TAGS = ['highway', 'crossing', 'traffic_signals:direction', 'traffic_calming', 'amenity', 'shelter'];

const response = await fetch(OVERPASS_API, { method: 'POST', body: new URLSearchParams({ data: query }), headers: { 'User-Agent': 'gali-quest-map-builder/0.1' } });
if (!response.ok) throw new Error(`OSM download failed: ${response.status} ${await response.text()}`);
const { osm3s, elements } = (await response.json()) as { osm3s: { timestamp_osm_base: string }; elements: RoadPoint[] };
const points = elements.map(({ id, lat, lon, tags }) => ({ id, lat, lon, tags: Object.fromEntries(Object.entries(tags).filter(([tag]) => KEPT_TAGS.includes(tag))) }));
const text = JSON.stringify({ osmDate: osm3s.timestamp_osm_base, points } satisfies RoadPointsSource);
await mkdir(dirname(DATA_FILES.roadPoints), { recursive: true });
await writeFile(DATA_FILES.roadPoints, text);
console.log(`Saved ${points.length} points, ${(text.length / 1e6).toFixed(2)} MB, to ${DATA_FILES.roadPoints}`);
