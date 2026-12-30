// Downloads the single things beside the roads that make a place recognisable: metro and railway stations, temples,
// mosques, gurudwaras and churches, water towers, chimneys and the towers of the big power lines.
//
//   npm run map:download-outer-places
//
// About 1 MB. Map data © OpenStreetMap contributors, available under the ODbL licence.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DATA_FILES } from './dataFiles';
import { KEPT_PLACE_TAGS } from './osmTags';
import { readFromOsm } from './overpass';

/** One such thing: a point, or the outline or line of it. */
export interface OuterPlace {
  id: number;
  line: Array<[lat: number, lon: number]>;
  tags: Record<string, string>;
}

export interface OuterPlacesSource {
  osmDate: string;
  places: OuterPlace[];
}

interface OverpassElement {
  id: number;
  type: 'node' | 'way';
  lat?: number;
  lon?: number;
  geometry?: Array<{ lat: number; lon: number }>;
  tags: Record<string, string>;
}

const { osmDate, elements } = await readFromOsm<OverpassElement>(
  `node[railway~"^(station|halt|stop)$"];
  way[railway=station];
  way[railway=platform];
  way[public_transport=station];
  nw[amenity=place_of_worship];
  nw[man_made~"^(water_tower|chimney|storage_tank|communications_tower)$"];
  node[power=tower];
  way[power=line];`,
  'out body geom',
);
const places = elements.map(({ id, lat, lon, geometry, tags }): OuterPlace => ({
  id,
  line: geometry ? geometry.map((spot) => [spot.lat, spot.lon]) : [[lat!, lon!]],
  tags: Object.fromEntries(Object.entries(tags ?? {}).filter(([tag]) => KEPT_PLACE_TAGS.includes(tag))),
}));
const text = JSON.stringify({ osmDate, places } satisfies OuterPlacesSource);
await mkdir(dirname(DATA_FILES.outerPlaces), { recursive: true });
await writeFile(DATA_FILES.outerPlaces, text);
console.log(`Saved ${places.length} places, ${(text.length / 1e6).toFixed(2)} MB, to ${DATA_FILES.outerPlaces}`);
