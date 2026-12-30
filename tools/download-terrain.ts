// Downloads the height of the land of the whole city, the detailed map and what lies round it, into
// data/sources/terrain/terrain.json.
//
//   npm run map:download-terrain
//
// Copernicus GLO-30 gives one height for every ~30 m square of the Earth, measured by radar. The radar
// sees roofs and treetops, not the street between them, so these numbers are never used as they are:
// tools/landHeights.ts works out the ground under them (generation-rules.json → terrain).
//
// © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS
// by the European Union and ESA; all rights reserved.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fromUrl } from 'geotiff';
import type * as z from 'zod';
import { mapArea } from '../src/config/worldConfig';
import { terrainSourceSchema } from '../src/schema/realitySchemas';
import { DATA_FILES } from './dataFiles';
import { packHeights } from './packedHeights';

const MAP_BOX = mapArea.outerArea.box;

const FILES_AT = 'https://copernicus-dem-30m.s3.amazonaws.com';

// The heights come in 1°×1° files named after their south-west corner; all of them have the same squares.
let terrain: Omit<z.infer<typeof terrainSourceSchema>, 'packedHeights'> | null = null;
let heights = new Int16Array();
for (let fileSouth = Math.floor(MAP_BOX.south); fileSouth < MAP_BOX.north; fileSouth++) {
  for (let fileWest = Math.floor(MAP_BOX.west); fileWest < MAP_BOX.east; fileWest++) {
    const fileName = `Copernicus_DSM_COG_10_N${String(fileSouth).padStart(2, '0')}_00_E${String(fileWest).padStart(3, '0')}_00_DEM`;
    // A "cloud-optimised" GeoTIFF: only the pixels we ask for get downloaded.
    const image = await (await fromUrl(`${FILES_AT}/${fileName}/${fileName}.tif`)).getImage();
    const [originLon, originLat] = image.getOrigin();
    const [degreesPerColumn, degreesPerRowNegative] = image.getResolution();
    const degreesPerRow = Math.abs(degreesPerRowNegative);
    if (!terrain) {
      const [firstColumn, firstRow] = [Math.floor((MAP_BOX.west - originLon) / degreesPerColumn), Math.floor((originLat - MAP_BOX.north) / degreesPerRow)];
      const [columns, rows] = [Math.ceil((MAP_BOX.east - originLon) / degreesPerColumn) - firstColumn, Math.ceil((originLat - MAP_BOX.south) / degreesPerRow) - firstRow];
      terrain = { source: 'Copernicus GLO-30 (DSM), Copernicus_DSM_COG_10', west: originLon + firstColumn * degreesPerColumn, north: originLat - firstRow * degreesPerRow, degreesPerColumn, degreesPerRow, columns, rows };
      heights = new Int16Array(columns * rows);
    }
    // Where this file's squares lie among those we want.
    const [column, row] = [Math.round((originLon - terrain.west) / degreesPerColumn), Math.round((terrain.north - originLat) / degreesPerRow)];
    const [left, top] = [Math.max(0, -column), Math.max(0, -row)];
    const [right, bottom] = [Math.min(image.getWidth(), terrain.columns - column), Math.min(image.getHeight(), terrain.rows - row)];
    const [part] = (await image.readRasters({ window: [left, top, right, bottom] })) as unknown as [Float32Array];
    part.forEach((height, index) => {
      const [across, down] = [left + (index % (right - left)), top + Math.floor(index / (right - left))];
      heights[(row + down) * terrain!.columns + column + across] = Math.round(height * 10);
    });
    console.log(`  ${fileName}: ${right - left} × ${bottom - top} heights`);
  }
}
const packedHeights = packHeights(heights);
await mkdir(dirname(DATA_FILES.terrain), { recursive: true });
await writeFile(DATA_FILES.terrain, JSON.stringify(terrainSourceSchema.parse({ ...terrain, packedHeights })));
console.log(`Saved ${terrain!.columns} × ${terrain!.rows} heights, ${heights.reduce((one, other) => Math.min(one, other)) / 10} to ${heights.reduce((one, other) => Math.max(one, other)) / 10} m above sea level, ${(packedHeights.length / 1e6).toFixed(1)} MB, to ${DATA_FILES.terrain}`);
