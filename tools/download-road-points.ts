// Downloads the single things OpenStreetMap knows on and beside the roads of the whole city: traffic signals,
// zebra crossings, bus stops, speed breakers and petrol pumps.
//
//   npm run map:download-road-points
//
// Well under 1 MB. Map data © OpenStreetMap contributors, available under the ODbL licence.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DATA_FILES } from './dataFiles';
import { KEPT_POINT_TAGS } from './osmTags';
import { readFromOsm } from './overpass';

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

const { osmDate, elements } = await readFromOsm<RoadPoint>(
  `node[highway~"^(traffic_signals|crossing|bus_stop)$"];
  node[traffic_calming];
  node[amenity=fuel];`,
  'out body',
);
const points = elements.map(({ id, lat, lon, tags }) => ({ id, lat, lon, tags: Object.fromEntries(Object.entries(tags).filter(([tag]) => KEPT_POINT_TAGS.includes(tag))) }));
const text = JSON.stringify({ osmDate, points } satisfies RoadPointsSource);
await mkdir(dirname(DATA_FILES.roadPoints), { recursive: true });
await writeFile(DATA_FILES.roadPoints, text);
console.log(`Saved ${points.length} points, ${(text.length / 1e6).toFixed(2)} MB, to ${DATA_FILES.roadPoints}`);
