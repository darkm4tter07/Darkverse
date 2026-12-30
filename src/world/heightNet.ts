// The slope of the land, read from a net of heights. Between the points it bends smoothly: straight lines from point to
// point would leave a crease at every one of them, and the roads, cut elsewhere than the ground, would dive under it there.

import type { Terrain } from '../schema/mapOutputSchemas';
import type { Bounds } from './mapBounds';

/** How much each of the four points round a place counts, for a place `share` of the way between the middle two (a cubic B-spline). */
function weightsAt(share: number): [number, number, number, number] {
  const rest = 1 - share;
  return [(rest * rest * rest) / 6, (3 * share * share * share - 6 * share * share + 4) / 6, (3 * rest * rest * rest - 6 * rest * rest + 4) / 6, (share * share * share) / 6];
}

/** Where the points of a net lie; `west` and `north` are those of its first point. */
export type NetPlace = Omit<Terrain, 'heightsMetres'>;

/** The net over a box, its points at whole steps from the centre of the map: so nets of different boxes have the same points where they overlap. */
export function netOver({ minX, maxX, minZ, maxZ }: Bounds, stepMetres: number): NetPlace {
  const [west, north] = [Math.floor(minX / stepMetres) * stepMetres, Math.floor(minZ / stepMetres) * stepMetres];
  return { west, north, stepMetres, columns: Math.ceil((maxX - west) / stepMetres) + 1, rows: Math.ceil((maxZ - north) / stepMetres) + 1 };
}

export class HeightNet {
  private readonly heightsMetres: Float32Array;
  /** For every square of the net how strongly the land bends there, in metres per metre per metre. */
  private readonly bends: Float32Array;

  /** Without heights it is flat until some are joined on. */
  constructor(private readonly net: NetPlace & Partial<Terrain>) {
    this.heightsMetres = new Float32Array(net.columns * net.rows);
    this.bends = new Float32Array(net.columns * net.rows);
    if (net.heightsMetres) this.join({ ...net, heightsMetres: net.heightsMetres });
  }

  /** Puts the heights of a part of the net in; its points must be points of this net. What lies outside this net is left out. */
  join({ west, north, stepMetres, columns, rows, heightsMetres }: Terrain): void {
    const { net } = this;
    const [firstColumn, firstRow] = [(west - net.west) / stepMetres, (north - net.north) / stepMetres];
    if (stepMetres !== net.stepMetres || !Number.isInteger(firstColumn) || !Number.isInteger(firstRow)) throw new Error('These heights belong to another net');
    const [fromColumn, toColumn] = [Math.max(0, firstColumn), Math.min(net.columns, firstColumn + columns)];
    const [fromRow, toRow] = [Math.max(0, firstRow), Math.min(net.rows, firstRow + rows)];
    for (let row = fromRow; row < toRow; row++) for (let column = fromColumn; column < toColumn; column++) this.heightsMetres[row * net.columns + column] = heightsMetres[(row - firstRow) * columns + column - firstColumn];
    // The squares beside it bend otherwise now, too.
    for (let row = Math.max(0, fromRow - 1); row < Math.min(net.rows, toRow + 1); row++) {
      for (let column = Math.max(0, fromColumn - 1); column < Math.min(net.columns, toColumn + 1); column++) {
        const here = this.pointAt(column, row);
        const eastWest = this.pointAt(column - 1, row) - 2 * here + this.pointAt(column + 1, row);
        const northSouth = this.pointAt(column, row - 1) - 2 * here + this.pointAt(column, row + 1);
        const twist = (this.pointAt(column + 1, row + 1) - this.pointAt(column + 1, row) - this.pointAt(column, row + 1) + here) * 2;
        this.bends[row * net.columns + column] = Math.max(Math.abs(eastWest), Math.abs(northSouth), Math.abs(twist)) / (stepMetres * stepMetres);
      }
    }
  }

  /** Past the edge the land goes on as high as at the edge. */
  private pointAt(column: number, row: number): number {
    const { columns, rows } = this.net;
    return this.heightsMetres[Math.max(0, Math.min(rows - 1, row)) * columns + Math.max(0, Math.min(columns - 1, column))];
  }

  at = (x: number, z: number): number => {
    const { west, north, stepMetres, columns, rows } = this.net;
    const across = Math.max(0, Math.min(columns - 1, (x - west) / stepMetres));
    const down = Math.max(0, Math.min(rows - 1, (z - north) / stepMetres));
    const [column, row] = [Math.floor(across), Math.floor(down)];
    const [east, south] = [weightsAt(across - column), weightsAt(down - row)];
    let heightMetres = 0;
    for (let rowOffset = 0; rowOffset < 4; rowOffset++) {
      let alongRow = 0;
      for (let columnOffset = 0; columnOffset < 4; columnOffset++) alongRow += this.pointAt(column + columnOffset - 1, row + rowOffset - 1) * east[columnOffset];
      heightMetres += alongRow * south[rowOffset];
    }
    return heightMetres;
  };

  /** How long a flat piece within `radiusMetres` of a spot may be and still lie within `errorMetres` of the land. */
  longestPieceNear(x: number, z: number, radiusMetres: number, errorMetres: number): number {
    const { west, north, stepMetres, columns, rows } = this.net;
    const clampTo = (last: number, place: number) => Math.max(0, Math.min(last, place));
    const [firstColumn, lastColumn] = [Math.floor((x - radiusMetres - west) / stepMetres), Math.ceil((x + radiusMetres - west) / stepMetres)].map((column) => clampTo(columns - 1, column));
    const [firstRow, lastRow] = [Math.floor((z - radiusMetres - north) / stepMetres), Math.ceil((z + radiusMetres - north) / stepMetres)].map((row) => clampTo(rows - 1, row));
    let strongestBend = 0;
    for (let row = firstRow; row <= lastRow; row++) for (let column = firstColumn; column <= lastColumn; column++) strongestBend = Math.max(strongestBend, this.bends[row * columns + column]);
    // A straight piece across a curve is furthest from it in its middle: bend × length² / 8.
    return Math.sqrt((8 * errorMetres) / Math.max(strongestBend, 1e-9));
  }
}
