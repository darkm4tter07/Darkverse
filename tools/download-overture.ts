// Downloads building outlines for MAP_BOX from Overture Maps into data/sources/overture/buildings.json.
//
//   npm run map:download-buildings
//
// Overture merges OSM buildings with outlines that Google and Microsoft traced from
// satellite images using machine learning. This area has thousands of houses that
// OSM volunteers never drew, and this is where they come from.
//
// Overture's building files are ~500 MB each and cover huge areas. Each file is split
// into "row groups" that list the bounding box of what's inside, so only the groups
// overlapping our box get downloaded (a few MB).
//
// Data © Overture Maps Foundation and OpenStreetMap contributors, ODbL licence.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import { mapArea } from '../src/config/worldConfig';
import { DATA_FILES } from './dataFiles';

const MAP_BOX = mapArea.box;

const STAC_CATALOG = 'https://stac.overturemaps.org';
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

interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

function boxesOverlap(first: Box, second: Box): boolean {
  return first.west <= second.east && first.east >= second.west && first.south <= second.north && first.north >= second.south;
}

const mapBox: Box = MAP_BOX;

// 1. Which release is newest, and which of its files overlap the map box?
const catalog = await (await fetch(`${STAC_CATALOG}/catalog.json`)).json();
const release: string = catalog.latest;
const collection = await (await fetch(`${STAC_CATALOG}/${release}/buildings/building/collection.json`)).json();
const itemLinks: string[] = collection.links.filter((link: { rel: string }) => link.rel === 'item').map((link: { href: string }) => link.href);
console.log(`Overture release ${release}: checking ${itemLinks.length} building files…`);

const fileUrls: string[] = [];
// The catalogue entries are tiny, so fetch them in batches rather than one by one.
for (let start = 0; start < itemLinks.length; start += 32) {
  const items = await Promise.all(itemLinks.slice(start, start + 32).map(async (link) => (await fetch(link)).json()));
  for (const item of items) {
    const [west, south, east, north] = item.bbox;
    if (boxesOverlap({ west, south, east, north }, mapBox)) fileUrls.push(item.assets.aws.href);
  }
}
console.log(`${fileUrls.length} files overlap the map box`);

// 2. In each file, read only the row groups whose bounding box overlaps the map box.
type ColumnStatistics = { min_value?: unknown; max_value?: unknown };
const buildings: OvertureBuilding[] = [];

for (const url of fileUrls) {
  const file = await asyncBufferFromUrl({ url });
  const metadata = await parquetMetadataAsync(file);

  let firstRowOfGroup = 0;
  for (const group of metadata.row_groups) {
    const statistics = new Map<string, ColumnStatistics>();
    for (const column of group.columns) {
      if (column.meta_data) statistics.set(column.meta_data.path_in_schema.join('.'), column.meta_data.statistics ?? {});
    }
    const groupBox: Box = {
      west: Number(statistics.get('bbox.xmin')?.min_value),
      east: Number(statistics.get('bbox.xmax')?.max_value),
      south: Number(statistics.get('bbox.ymin')?.min_value),
      north: Number(statistics.get('bbox.ymax')?.max_value),
    };
    const rowCount = Number(group.num_rows);

    if (boxesOverlap(groupBox, mapBox)) {
      const rows = await parquetReadObjects({
        file,
        metadata,
        compressors,
        columns: ['id', 'bbox', 'geometry', 'height', 'num_floors', 'sources'],
        rowStart: firstRowOfGroup,
        rowEnd: firstRowOfGroup + rowCount,
      });
      for (const row of rows) {
        const rowBox: Box = { west: row.bbox.xmin, east: row.bbox.xmax, south: row.bbox.ymin, north: row.bbox.ymax };
        if (!boxesOverlap(rowBox, mapBox)) continue;
        // Overture buildings are polygons; a few are multipolygons, whose first part is the main building.
        const geometry = row.geometry;
        const outerRing: [number, number][] | undefined =
          geometry?.type === 'Polygon' ? geometry.coordinates[0] : geometry?.type === 'MultiPolygon' ? geometry.coordinates[0][0] : undefined;
        if (!outerRing) continue;
        buildings.push({
          id: row.id,
          outline: outerRing,
          heightMetres: row.height ?? null,
          floors: row.num_floors ?? null,
          drawnBy: row.sources?.[0]?.dataset ?? 'unknown',
        });
      }
      console.log(`  read row group with ${rowCount} rows → ${buildings.length} buildings in the box so far`);
    }
    firstRowOfGroup += rowCount;
  }
}

await mkdir(dirname(OUTPUT_FILE), { recursive: true });
await writeFile(OUTPUT_FILE, JSON.stringify({ release, buildings }));

const countsBySource = new Map<string, number>();
for (const building of buildings) countsBySource.set(building.drawnBy, (countsBySource.get(building.drawnBy) ?? 0) + 1);
console.log(`Saved ${buildings.length} buildings to ${OUTPUT_FILE}`);
console.log('Drawn by:', Object.fromEntries(countsBySource));
console.log(`With a height: ${buildings.filter((building) => building.heightMetres !== null).length}`);
