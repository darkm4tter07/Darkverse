import { mapArea } from '../config/worldConfig';

// A flat projection around the map centre. Over a map a few km wide the error is
// well under a metre, so the heavier projections used by real map software aren't needed.
// The two numbers are the size of one degree on the Earth, not design choices.
const METRES_PER_DEGREE_LAT = 110_574;
const METRES_PER_DEGREE_LON = 111_320 * Math.cos((mapArea.centre.lat * Math.PI) / 180);

export interface WorldPoint {
  x: number;
  z: number;
}

// World axes: x points east, z points south, y is up. North is -z, which is the
// direction a three.js camera faces by default.
export function toWorld(lat: number, lon: number): WorldPoint {
  return {
    x: (lon - mapArea.centre.lon) * METRES_PER_DEGREE_LON,
    z: -(lat - mapArea.centre.lat) * METRES_PER_DEGREE_LAT,
  };
}

export function toLatLon(x: number, z: number): { lat: number; lon: number } {
  return {
    lat: mapArea.centre.lat - z / METRES_PER_DEGREE_LAT,
    lon: mapArea.centre.lon + x / METRES_PER_DEGREE_LON,
  };
}

/** Chunks are named by their grid column and row, e.g. "3_-2". */
export function chunkKeyAt(x: number, z: number): string {
  return `${Math.floor(x / mapArea.chunkSizeMetres)}_${Math.floor(z / mapArea.chunkSizeMetres)}`;
}

export function chunkGridPosition(key: string): { column: number; row: number } {
  const [column, row] = key.split('_').map(Number);
  return { column, row };
}
