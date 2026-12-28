// The slope of the land, read from a net of heights. Between the points it bends smoothly: straight lines from point to
// point would leave a crease at every one of them, and the roads, cut elsewhere than the ground, would dive under it there.

import type { Terrain } from '../schema/mapOutputSchemas';

/** How much each of the four points round a place counts, for a place `share` of the way between the middle two (a cubic B-spline). */
function weightsAt(share: number): [number, number, number, number] {
  const rest = 1 - share;
  return [(rest * rest * rest) / 6, (3 * share * share * share - 6 * share * share + 4) / 6, (3 * rest * rest * rest - 6 * rest * rest + 4) / 6, (share * share * share) / 6];
}

export class HeightNet {
  /** For every square of the net how strongly the land bends there, in metres per metre per metre. */
  private readonly bends: Float32Array;

  constructor(private readonly net: Terrain) {
    const { columns, rows, stepMetres } = net;
    this.bends = new Float32Array(columns * rows);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const here = this.pointAt(column, row);
        const eastWest = this.pointAt(column - 1, row) - 2 * here + this.pointAt(column + 1, row);
        const northSouth = this.pointAt(column, row - 1) - 2 * here + this.pointAt(column, row + 1);
        const twist = (this.pointAt(column + 1, row + 1) - this.pointAt(column + 1, row) - this.pointAt(column, row + 1) + here) * 2;
        this.bends[row * columns + column] = Math.max(Math.abs(eastWest), Math.abs(northSouth), Math.abs(twist)) / (stepMetres * stepMetres);
      }
    }
  }

  /** Past the edge the land goes on as high as at the edge. */
  private pointAt(column: number, row: number): number {
    const { columns, rows, heightsMetres } = this.net;
    return heightsMetres[Math.max(0, Math.min(rows - 1, row)) * columns + Math.max(0, Math.min(columns - 1, column))];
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
