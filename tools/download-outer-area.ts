// Downloads what the city round the detailed map is made of (buildings, roads, water, parks) from Overture Maps.
//
//   npm run map:download-outer
//
// The box is data/config/map-area.json → outerArea. The file it writes is big and not kept in git; the small game
// files made from it (npm run map:build-outer) are.
//
// Data © Overture Maps Foundation and OpenStreetMap contributors, ODbL licence.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { mapArea } from '../src/config/worldConfig';
import { DATA_FILES } from './dataFiles';
import { OvertureReader, type OvertureRow } from './overture';

/** A list of [lon, lat] pairs. */
export type LonLatLine = [number, number][];

export interface OuterAreaSource {
  release: string;
  buildings: Array<{ outline: LonLatLine; heightMetres: number | null; floors: number | null }>;
  roads: Array<{ line: LonLatLine; class: string; name: string | null; isBridge: boolean; isTunnel: boolean }>;
  areas: Array<{ kind: 'water' | 'park'; outline: LonLatLine }>;
  waterLines: Array<{ class: string; line: LonLatLine; name: string | null }>;
}

const { box, mostDownloadMegabytes } = mapArea.outerArea;
const overture = await OvertureReader.ofNewestRelease(mostDownloadMegabytes * 1e6);
const source: OuterAreaSource = { release: overture.release, buildings: [], roads: [], areas: [], waterLines: [] };

/** The outer rings of a polygon or of each part of a multipolygon; holes are left out. */
function outlinesOf({ geometry }: OvertureRow): LonLatLine[] {
  if (geometry?.type === 'Polygon') return [geometry.coordinates[0]];
  return geometry?.type === 'MultiPolygon' ? geometry.coordinates.map((part: LonLatLine[]) => part[0]) : [];
}

await overture.readRows('buildings/building', box, ['geometry', 'height', 'num_floors'], (row) => {
  const [outline] = outlinesOf(row);
  if (outline) source.buildings.push({ outline, heightMetres: row.height ?? null, floors: row.num_floors ?? null });
});
await overture.readRows('transportation/segment', box, ['geometry', 'subtype', 'class', 'names', 'road_flags'], (row) => {
  if (row.subtype !== 'road' || row.geometry?.type !== 'LineString') return;
  const flags: string[] = (row.road_flags ?? []).flatMap((rule: { values?: string[] }) => rule.values ?? []);
  source.roads.push({ line: row.geometry.coordinates, class: row.class ?? 'unknown', name: row.names?.primary ?? null, isBridge: flags.includes('is_bridge'), isTunnel: flags.includes('is_tunnel') });
});
await overture.readRows('base/water', box, ['geometry', 'class', 'names'], (row) => {
  if (row.geometry?.type === 'LineString') source.waterLines.push({ class: row.class ?? 'unknown', line: row.geometry.coordinates, name: row.names?.primary ?? null });
  for (const outline of outlinesOf(row)) source.areas.push({ kind: 'water', outline });
});
await overture.readRows('base/land_use', box, ['geometry', 'subtype', 'class'], (row) => {
  if (row.subtype === 'park' || row.class === 'grass') for (const outline of outlinesOf(row)) source.areas.push({ kind: 'park', outline });
});

await mkdir(dirname(DATA_FILES.outerArea), { recursive: true });
await writeFile(DATA_FILES.outerArea, JSON.stringify(source));
console.log(`Saved ${source.buildings.length} buildings, ${source.roads.length} roads, ${source.areas.length} areas and ${source.waterLines.length} water lines to ${DATA_FILES.outerArea}`);
