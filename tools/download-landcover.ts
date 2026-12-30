// Downloads ESA WorldCover land cover into data/sources/landcover/.
//
//   npm run map:download-landcover         the detailed map  → worldcover.json
//   npm run map:download-outer-landcover   the city round it → outer-worldcover.json (packed, it is a million times a number)
//
// WorldCover labels every ~10 m square of the Earth (built-up, trees, grass, bare,
// water…) from Sentinel satellite images. Too coarse to see single houses, but enough
// to tell packed houses apart from open ground, which decides where houses get generated.
//
// Data © ESA WorldCover project 2021, contains modified Copernicus Sentinel data,
// CC BY 4.0 licence.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fromUrl } from 'geotiff';
import { mapArea } from '../src/config/worldConfig';
import { DATA_FILES } from './dataFiles';

/** Where the squares of the outer city's file lie; `packedClasses`: one byte each, row by row, gzipped. */
export interface PackedLandCover {
  west: number;
  north: number;
  degreesPerColumn: number;
  degreesPerRow: number;
  columns: number;
  rows: number;
  packedClasses: string;
}

const isOuter = process.argv.includes('outer');
const MAP_BOX = isOuter ? mapArea.outerArea.box : mapArea.box;

// WorldCover is cut into 3°×3° files named after their south-west corner.
const tileSouth = Math.floor(MAP_BOX.south / 3) * 3;
const tileWest = Math.floor(MAP_BOX.west / 3) * 3;
const tileName = `N${String(tileSouth).padStart(2, '0')}E${String(tileWest).padStart(3, '0')}`;
const TILE_URL = `https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_${tileName}_Map.tif`;
const OUTPUT_FILE = isOuter ? DATA_FILES.outerLandCover : DATA_FILES.landCover;

// The file is a "cloud-optimised" GeoTIFF: only the pixels we ask for get downloaded.
const tiff = await fromUrl(TILE_URL);
const image = await tiff.getImage();
const [originLon, originLat] = image.getOrigin();
const [degreesPerColumn, degreesPerRowNegative] = image.getResolution();
const degreesPerRow = Math.abs(degreesPerRowNegative);

const firstColumn = Math.floor((MAP_BOX.west - originLon) / degreesPerColumn);
const lastColumn = Math.ceil((MAP_BOX.east - originLon) / degreesPerColumn);
const firstRow = Math.floor((originLat - MAP_BOX.north) / degreesPerRow);
const lastRow = Math.ceil((originLat - MAP_BOX.south) / degreesPerRow);

const [classes] = (await image.readRasters({ window: [firstColumn, firstRow, lastColumn, lastRow] })) as unknown as [Uint8Array];

const landCover = {
  source: 'ESA WorldCover 10m 2021 v200',
  // Top-left corner of the top-left cell, and the size of one cell, in degrees.
  west: originLon + firstColumn * degreesPerColumn,
  north: originLat - firstRow * degreesPerRow,
  degreesPerColumn,
  degreesPerRow,
  columns: lastColumn - firstColumn,
  rows: lastRow - firstRow,
};

await mkdir(dirname(OUTPUT_FILE), { recursive: true });
await writeFile(OUTPUT_FILE, JSON.stringify(isOuter ? { ...landCover, packedClasses: gzipSync(classes).toString('base64') } : { ...landCover, classes: Array.from(classes) }));

const CLASS_NAMES: Record<number, string> = {
  10: 'trees', 20: 'shrubs', 30: 'grass', 40: 'crops', 50: 'built-up', 60: 'bare ground', 70: 'snow', 80: 'water', 90: 'wetland', 95: 'mangroves', 100: 'moss',
};
const counts = new Map<string, number>();
for (const code of classes) counts.set(CLASS_NAMES[code] ?? `code ${code}`, (counts.get(CLASS_NAMES[code] ?? `code ${code}`) ?? 0) + 1);
console.log(`Saved ${landCover.columns}×${landCover.rows} cells from ${tileName} to ${OUTPUT_FILE}`);
console.log('Share of the map box:', Object.fromEntries([...counts].map(([name, count]) => [name, `${((count / classes.length) * 100).toFixed(0)}%`])));
