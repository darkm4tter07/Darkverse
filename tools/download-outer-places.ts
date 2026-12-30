// Downloads the single things beside the roads that make a place recognisable: metro and railway stations, temples,
// mosques, gurudwaras and churches, water towers, chimneys and the towers of the big power lines.
//
//   npm run map:download-outer-places
//
// About 1 MB. Map data © OpenStreetMap contributors, available under the ODbL licence.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { mapArea } from '../src/config/worldConfig';
import { DATA_FILES } from './dataFiles';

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

const OVERPASS_API = 'https://overpass-api.de/api/interpreter';
const { south, west, north, east } = mapArea.outerArea.box;
const query = `[out:json][timeout:180][bbox:${south},${west},${north},${east}];
(
  node[railway~"^(station|halt|stop)$"];
  way[railway=station];
  way[railway=platform];
  way[public_transport=station];
  nw[amenity=place_of_worship];
  nw[man_made~"^(water_tower|chimney|storage_tank|communications_tower)$"];
  node[power=tower];
  way[power=line];
);
out body geom;`;
/** What the game has a use for. */
const KEPT_TAGS = ['name', 'railway', 'station', 'subway', 'public_transport', 'network', 'amenity', 'religion', 'man_made', 'power', 'building', 'height', 'layer', 'colour'];

const response = await fetch(OVERPASS_API, { method: 'POST', body: new URLSearchParams({ data: query }), headers: { 'User-Agent': 'gali-quest-map-builder/0.1' } });
if (!response.ok) throw new Error(`OSM download failed: ${response.status} ${await response.text()}`);
const { osm3s, elements } = (await response.json()) as { osm3s: { timestamp_osm_base: string }; elements: OverpassElement[] };
const places = elements.map(({ id, lat, lon, geometry, tags }): OuterPlace => ({
  id,
  line: geometry ? geometry.map((spot) => [spot.lat, spot.lon]) : [[lat!, lon!]],
  tags: Object.fromEntries(Object.entries(tags ?? {}).filter(([tag]) => KEPT_TAGS.includes(tag))),
}));
const text = JSON.stringify({ osmDate: osm3s.timestamp_osm_base, places } satisfies OuterPlacesSource);
await mkdir(dirname(DATA_FILES.outerPlaces), { recursive: true });
await writeFile(DATA_FILES.outerPlaces, text);
console.log(`Saved ${places.length} places, ${(text.length / 1e6).toFixed(2)} MB, to ${DATA_FILES.outerPlaces}`);
