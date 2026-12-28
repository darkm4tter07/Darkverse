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
import { mapArea } from '../src/config/worldConfig';
import { terrainSourceSchema } from '../src/schema/realitySchemas';
import { DATA_FILES } from './dataFiles';

const MAP_BOX = mapArea.outerArea.box;

// The heights come in 1°×1° files named after their south-west corner.
const tileName = `Copernicus_DSM_COG_10_N${String(Math.floor(MAP_BOX.south)).padStart(2, '0')}_00_E${String(Math.floor(MAP_BOX.west)).padStart(3, '0')}_00_DEM`;

// A "cloud-optimised" GeoTIFF: only the pixels we ask for get downloaded.
const image = await (await fromUrl(`https://copernicus-dem-30m.s3.amazonaws.com/${tileName}/${tileName}.tif`)).getImage();
const [originLon, originLat] = image.getOrigin();
const [degreesPerColumn, degreesPerRowNegative] = image.getResolution();
const degreesPerRow = Math.abs(degreesPerRowNegative);

const firstColumn = Math.floor((MAP_BOX.west - originLon) / degreesPerColumn);
const lastColumn = Math.ceil((MAP_BOX.east - originLon) / degreesPerColumn);
const firstRow = Math.floor((originLat - MAP_BOX.north) / degreesPerRow);
const lastRow = Math.ceil((originLat - MAP_BOX.south) / degreesPerRow);
const [heights] = (await image.readRasters({ window: [firstColumn, firstRow, lastColumn, lastRow] })) as unknown as [Float32Array];

const terrain = terrainSourceSchema.parse({
  source: 'Copernicus GLO-30 (DSM), Copernicus_DSM_COG_10',
  west: originLon + firstColumn * degreesPerColumn,
  north: originLat - firstRow * degreesPerRow,
  degreesPerColumn,
  degreesPerRow,
  columns: lastColumn - firstColumn,
  rows: lastRow - firstRow,
  heightsMetres: Array.from(heights, (height) => Math.round(height * 10) / 10),
});
await mkdir(dirname(DATA_FILES.terrain), { recursive: true });
await writeFile(DATA_FILES.terrain, JSON.stringify(terrain));
console.log(`Saved ${terrain.columns} × ${terrain.rows} heights, ${terrain.heightsMetres.reduce((one, other) => Math.min(one, other))} to ${terrain.heightsMetres.reduce((one, other) => Math.max(one, other))} m above sea level, to ${DATA_FILES.terrain}`);
