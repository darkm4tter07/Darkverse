// Reading the road surface a person painted over the satellite picture (data/reality/painted-roads.json).
// The strokes are laid on a fine grid, then each road's width and place are read from the paint along it.
// Settings: data/config/generation-rules.json → paintedRoads.

import { generationRules, mapArea } from '../src/config/worldConfig';
import type { PaintedRoads } from '../src/schema/realitySchemas';
import { distanceToSegment } from '../src/world/geometry';
import { toWorld, type WorldPoint } from '../src/world/projection';
import { acrossOf } from './roadMoves';

const paintRules = generationRules.paintedRoads;

const BARE = 0;
const PAINTED = 1;
const PAINTED_BY_ESTIMATE = 2;

/** The whole map box as a grid of small squares: bare, painted, or painted where the road's edges could not be seen. */
export class PaintSheet {
  readonly cellMetres = paintRules.cellMetres;
  private readonly west: number;
  private readonly north: number;
  private readonly columns: number;
  private readonly rows: number;
  private readonly cells: Uint8Array;
  private paintedCells = 0;

  constructor(strokes: PaintedRoads['strokes']) {
    const southWest = toWorld(mapArea.box.south, mapArea.box.west);
    const northEast = toWorld(mapArea.box.north, mapArea.box.east);
    this.west = southWest.x;
    this.north = northEast.z;
    this.columns = Math.ceil((northEast.x - southWest.x) / this.cellMetres);
    this.rows = Math.ceil((southWest.z - northEast.z) / this.cellMetres);
    this.cells = new Uint8Array(this.columns * this.rows);
    // In the order they were drawn, so an eraser stroke rubs out only the paint laid before it.
    for (const stroke of strokes) this.replay(stroke);
    for (const cell of this.cells) if (cell !== BARE) this.paintedCells++;
  }

  get hasPaint(): boolean {
    return this.paintedCells > 0;
  }

  private cellAt(x: number, z: number): number {
    const column = Math.floor((x - this.west) / this.cellMetres);
    const row = Math.floor((z - this.north) / this.cellMetres);
    return column >= 0 && row >= 0 && column < this.columns && row < this.rows ? this.cells[row * this.columns + column] : BARE;
  }

  isPainted(x: number, z: number): boolean {
    return this.cellAt(x, z) !== BARE;
  }

  isEstimate(x: number, z: number): boolean {
    return this.cellAt(x, z) === PAINTED_BY_ESTIMATE;
  }

  private replay(stroke: PaintedRoads['strokes'][number]): void {
    const brushPath: WorldPoint[] = [];
    for (let index = 0; index < stroke.line.length; index += 2) brushPath.push(toWorld(stroke.line[index], stroke.line[index + 1]));
    // A single dab is a stroke that ends where it began.
    if (brushPath.length === 1) brushPath.push(brushPath[0]);
    const radius = stroke.widthMetres / 2;
    const paintOrBare = stroke.tool === 'eraser' ? BARE : stroke.isEstimated ? PAINTED_BY_ESTIMATE : PAINTED;
    for (let index = 0; index < brushPath.length - 1; index++) {
      const start = brushPath[index];
      const end = brushPath[index + 1];
      const firstColumn = Math.max(0, Math.floor((Math.min(start.x, end.x) - radius - this.west) / this.cellMetres));
      const lastColumn = Math.min(this.columns - 1, Math.floor((Math.max(start.x, end.x) + radius - this.west) / this.cellMetres));
      const firstRow = Math.max(0, Math.floor((Math.min(start.z, end.z) - radius - this.north) / this.cellMetres));
      const lastRow = Math.min(this.rows - 1, Math.floor((Math.max(start.z, end.z) + radius - this.north) / this.cellMetres));
      for (let row = firstRow; row <= lastRow; row++) {
        for (let column = firstColumn; column <= lastColumn; column++) {
          const cellCentreX = this.west + (column + 0.5) * this.cellMetres;
          const cellCentreZ = this.north + (row + 0.5) * this.cellMetres;
          if (distanceToSegment(cellCentreX, cellCentreZ, start, end) <= radius) this.cells[row * this.columns + column] = paintOrBare;
        }
      }
    }
  }
}

/** What the paint says about a road at one place along it. */
export interface PaintReading {
  alongMetres: number;
  widthMetres: number;
  /** How far the middle of the paint lies from the road's line, towards the road's `acrossOf` side; negative is the other side. */
  middleLiesAcrossMetres: number;
  /** True where trees or shadow hid the road's edges from whoever painted it. */
  isEstimated: boolean;
}

/**
 * One look across a road from a point on its line: the strip of paint on the line, or else the nearest one.
 * Null when there is no paint close enough to be this road's, or when the strip runs on past the reach, which is
 * a crossing road and says nothing about this road's width.
 */
function lookAcrossPaint(sheet: PaintSheet, origin: WorldPoint, across: WorldPoint): Omit<PaintReading, 'alongMetres'> | null {
  const reach = paintRules.lookSidewaysUpToMetres;
  const step = sheet.cellMetres / 2;
  let nearestStrip: { from: number; to: number; runsPastReach: boolean; distance: number } | null = null;
  let stripBeganAt: number | null = null;
  for (let offset = -reach; offset <= reach + step; offset += step) {
    const isPastReach = offset > reach;
    const isPainted = !isPastReach && sheet.isPainted(origin.x + across.x * offset, origin.z + across.z * offset);
    if (isPainted && stripBeganAt === null) stripBeganAt = offset;
    if (!isPainted && stripBeganAt !== null) {
      const from = stripBeganAt;
      const to = offset - step;
      const distance = from <= 0 && to >= 0 ? 0 : Math.min(Math.abs(from), Math.abs(to));
      if (!nearestStrip || distance < nearestStrip.distance) nearestStrip = { from, to, runsPastReach: from === -reach || isPastReach, distance };
      stripBeganAt = null;
    }
  }
  if (!nearestStrip || nearestStrip.runsPastReach || nearestStrip.distance > paintRules.stripBelongsWithinMetres) return null;
  const middle = (nearestStrip.from + nearestStrip.to) / 2;
  return { widthMetres: nearestStrip.to - nearestStrip.from + step, middleLiesAcrossMetres: middle, isEstimated: sheet.isEstimate(origin.x + across.x * middle, origin.z + across.z * middle) };
}

/** The middle value of a list of numbers. */
function middleOf(values: number[]): number {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * What the paint says about a road, piece by piece along it. Each piece gives the middle value of its looks,
 * so one shaky bit of painting does not show. Pieces with too little paint are left out.
 */
export function paintAlongRoad(sheet: PaintSheet, roadLine: WorldPoint[]): PaintReading[] {
  const looks: PaintReading[] = [];
  let lengthMetres = 0;
  for (let index = 0; index < roadLine.length - 1; index++) {
    const start = roadLine[index];
    const end = roadLine[index + 1];
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    if (length === 0) continue;
    const along = { x: (end.x - start.x) / length, z: (end.z - start.z) / length };
    const across = acrossOf(along);
    for (let distance = paintRules.lookEveryMetres / 2; distance < length; distance += paintRules.lookEveryMetres) {
      const look = lookAcrossPaint(sheet, { x: start.x + along.x * distance, z: start.z + along.z * distance }, across);
      if (look) looks.push({ alongMetres: lengthMetres + distance, ...look });
    }
    lengthMetres += length;
  }

  const pieceCount = Math.max(1, Math.round(lengthMetres / paintRules.pieceMetres));
  const pieceLength = lengthMetres / pieceCount;
  const looksByPiece: PaintReading[][] = Array.from({ length: pieceCount }, () => []);
  for (const look of looks) looksByPiece[Math.min(pieceCount - 1, Math.floor(look.alongMetres / pieceLength))].push(look);
  return looksByPiece
    .filter((pieceLooks) => pieceLooks.length >= paintRules.looksNeededPerPiece)
    .map((pieceLooks) => ({
      alongMetres: middleOf(pieceLooks.map((look) => look.alongMetres)),
      widthMetres: middleOf(pieceLooks.map((look) => look.widthMetres)),
      middleLiesAcrossMetres: middleOf(pieceLooks.map((look) => look.middleLiesAcrossMetres)),
      isEstimated: pieceLooks.filter((look) => look.isEstimated).length > pieceLooks.length / 2,
    }));
}

/**
 * How far the middle of the paint lies across a road at a given distance along it, judged between the readings
 * on either side of that place. Null when the nearest reading is too far away to say anything about it.
 */
export function paintMiddleAt(readings: PaintReading[], alongMetres: number): number | null {
  if (readings.length === 0) return null;
  const readingAfter = readings.find((reading) => reading.alongMetres >= alongMetres);
  const readingBefore = [...readings].reverse().find((reading) => reading.alongMetres <= alongMetres);
  const nearest = [readingBefore, readingAfter].filter((reading) => reading !== undefined);
  if (nearest.every((reading) => Math.abs(reading.alongMetres - alongMetres) > paintRules.pieceMetres * 2)) return null;
  if (!readingBefore || !readingAfter || readingAfter.alongMetres === readingBefore.alongMetres) return nearest[0].middleLiesAcrossMetres;
  const shareOfWay = (alongMetres - readingBefore.alongMetres) / (readingAfter.alongMetres - readingBefore.alongMetres);
  return readingBefore.middleLiesAcrossMetres + (readingAfter.middleLiesAcrossMetres - readingBefore.middleLiesAcrossMetres) * shareOfWay;
}
