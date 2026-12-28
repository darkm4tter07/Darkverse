// Downloads building outlines for MAP_BOX from Overture Maps into data/sources/overture/buildings.json.
//
//   npm run map:download-buildings
//
// Overture merges OSM buildings with outlines that Google and Microsoft traced from
// satellite images using machine learning. This area has thousands of houses that
// OSM volunteers never drew, and this is where they come from.
//
// Data © Overture Maps Foundation and OpenStreetMap contributors, ODbL licence.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { mapArea } from '../src/config/worldConfig';
import { DATA_FILES } from './dataFiles';
import { OvertureReader } from './overture';

const OUTPUT_FILE = DATA_FILES.satelliteBuildings;

export interface OvertureBuilding {
  id: string;
  /** Outer ring as [lon, lat] pairs. */
  outline: [number, number][];
  heightMetres: number | null;
  floors: number | null;
  /** Who drew the outline first: "OpenStreetMap", "Google Open Buildings", "Microsoft ML Buildings"… */
  drawnBy: string;
}

const overture = await OvertureReader.ofNewestRelease();
const buildings: OvertureBuilding[] = [];
await overture.readRows('buildings/building', mapArea.box, ['id', 'geometry', 'height', 'num_floors', 'sources'], (row) => {
  // Overture buildings are polygons; a few are multipolygons, whose first part is the main building.
  const outline: [number, number][] | undefined = row.geometry?.type === 'Polygon' ? row.geometry.coordinates[0] : row.geometry?.type === 'MultiPolygon' ? row.geometry.coordinates[0][0] : undefined;
  if (outline) buildings.push({ id: row.id, outline, heightMetres: row.height ?? null, floors: row.num_floors ?? null, drawnBy: row.sources?.[0]?.dataset ?? 'unknown' });
});

await mkdir(dirname(OUTPUT_FILE), { recursive: true });
await writeFile(OUTPUT_FILE, JSON.stringify({ release: overture.release, buildings }));

const countsBySource = new Map<string, number>();
for (const building of buildings) countsBySource.set(building.drawnBy, (countsBySource.get(building.drawnBy) ?? 0) + 1);
console.log(`Saved ${buildings.length} buildings to ${OUTPUT_FILE}`);
console.log('Drawn by:', Object.fromEntries(countsBySource));
console.log(`With a height: ${buildings.filter((building) => building.heightMetres !== null).length}`);
