// Fills the two files of single things beside the roads for the whole city: signals, zebra crossings and bus stops;
// metro and railway stations, power lines and their towers, water towers.
//
//   npm run map:download-outer-points
//
// They are OpenStreetMap's, but come by way of Overture: OpenStreetMap's own service often turns away a request for so big
// a box. Overture has no speed breakers, petrol pumps and temples there; what the files already hold of those stays.
// About 25 MB to download. Data © Overture Maps Foundation and OpenStreetMap contributors, ODbL licence.

import { writeFile } from 'node:fs/promises';
import { mapArea } from '../src/config/worldConfig';
import { DATA_FILES, readJson } from './dataFiles';
import type { OuterPlace, OuterPlacesSource } from './download-outer-places';
import type { RoadPoint, RoadPointsSource } from './download-road-points';
import { KEPT_PLACE_TAGS, KEPT_POINT_TAGS } from './osmTags';
import { OvertureReader } from './overture';

const MOST_BYTES = 60e6;
const POINT_CLASSES = ['traffic_signals', 'crossing', 'bus_stop'];
const PLACE_CLASSES = ['subway_station', 'railway_station', 'railway_halt', 'stop_position', 'platform', 'water_tower', 'storage_tank', 'communication_tower', 'chimney', 'power_tower', 'power_line'];

const roadPoints = (await readJson(DATA_FILES.roadPoints)) as RoadPointsSource;
const outerPlaces = (await readJson(DATA_FILES.outerPlaces)) as OuterPlacesSource;
const pointById = new Map<number, RoadPoint>(roadPoints.points.map((point) => [point.id, point]));
const placeById = new Map<number, OuterPlace>(outerPlaces.places.map((place) => [place.id, place]));
const kept = (tags: Record<string, string>, names: string[]) => Object.fromEntries(Object.entries(tags).filter(([tag]) => names.includes(tag)));

const reader = await OvertureReader.ofNewestRelease(MOST_BYTES);
await reader.readRows('base/infrastructure', mapArea.outerArea.box, ['geometry', 'class', 'names', 'source_tags', 'sources'], ({ geometry, class: kind, names, source_tags: sourceTags, sources }) => {
  // "n1309647589@3": a point, its id, its third version.
  const id = Number(/^[nw](\d+)/.exec(sources?.[0]?.record_id ?? '')?.[1]);
  if (!id) return;
  const tags: Record<string, string> = { ...sourceTags, ...(names?.primary ? { name: names.primary } : {}) };
  if (POINT_CLASSES.includes(kind) && geometry.type === 'Point') {
    const [lon, lat] = geometry.coordinates;
    pointById.set(id, { id, lat, lon, tags: kept(tags, KEPT_POINT_TAGS) });
  }
  if (!PLACE_CLASSES.includes(kind)) return;
  const line: Array<[number, number]> | undefined = { Point: [geometry.coordinates], LineString: geometry.coordinates, Polygon: geometry.coordinates[0] }[geometry.type as string];
  if (line) placeById.set(id, { id, line: line.map(([lon, lat]) => [lat, lon]), tags: kept(tags, KEPT_PLACE_TAGS) });
});

const osmDate = `Overture ${reader.release}`;
await writeFile(DATA_FILES.roadPoints, JSON.stringify({ osmDate, points: [...pointById.values()] } satisfies RoadPointsSource));
await writeFile(DATA_FILES.outerPlaces, JSON.stringify({ osmDate, places: [...placeById.values()] } satisfies OuterPlacesSource));
console.log(`Saved ${pointById.size} points and ${placeById.size} places`);
