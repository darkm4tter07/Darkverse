// The canals, rivers, ponds and drains, cut into the land: how low the ground is at any spot in them and how deep the water.
// The nala of the detailed map has a shape of its own (nalaShape.ts); this is all other water.
//
// The outline of the water is where the bank begins to slope down. The water lies level some way below, so where its edge
// shows is wherever the bank dips under it, and that wanders a little.

import { generationRules } from '../config/worldConfig';
import type { Nala } from '../schema/mapOutputSchemas';
import type { OuterLand } from '../schema/outerSchemas';
import { boxAround, distanceToSegment, easeInOut, nearestPointOnSegment, pointsFromFlat, polygonArea, withPointsEvery } from './geometry';
import type { HeightNet } from './heightNet';
import type { Bounds } from './mapBounds';
import { toMetres, unpackLine } from './outerPlaces';
import type { WorldPoint } from './projection';

const rules = generationRules.water;
const MAP_CENTRE = { x: 0, z: 0 };
/** Water is looked up in squares this wide. Not a game decision. */
const SQUARE_METRES = 48;
/** How far beyond a square its edges are kept: a spot in it may be this far from its bank and still be on it. */
const REACH_METRES = Math.max(rules.open.bankMetres, rules.nala.bankMetres) + rules.raggedMetres;

interface Edge {
  start: WorldPoint;
  end: WorldPoint;
  /** Where a line of water ends it runs on into other water: no bank there. */
  isOpenEnd?: boolean;
  /** How high the water stands along it, for all water but the long outlines of rivers and big canals. */
  levelsMetres?: { start: number; end: number };
}

interface WaterBody {
  isNala: boolean;
  bankMetres: number;
  deepestMetres: number;
  /** Its edges are known this far from them. All across a line of water, for its level is written on its edges. */
  reachMetres: number;
  /** A pond's water is level all over. */
  levelMetres?: number;
}

/** One body of water in one square: the edges near it, and whether the middle of the square is in the water, from which every other spot follows. */
interface WaterHere {
  body: WaterBody;
  edges: Edge[];
  isMiddleInside: boolean;
}

interface Causeway extends Edge {
  halfWidthMetres: number;
}

interface Square {
  middle: WorldPoint;
  water: WaterHere[];
  causeways: Causeway[];
}

export interface WaterAt {
  isNala: boolean;
  /** How high the water stands. */
  levelMetres: number;
  bedMetres: number;
}

const squareKey = (column: number, row: number) => column * 100000 + row;

/** Whether the straight lines from `from` to `to` and along an edge cross. */
function crosses(from: WorldPoint, to: WorldPoint, { start, end }: Edge): boolean {
  const side = (one: WorldPoint, other: WorldPoint, spot: WorldPoint) => (other.x - one.x) * (spot.z - one.z) - (other.z - one.z) * (spot.x - one.x) > 0;
  return side(from, to, start) !== side(from, to, end) && side(start, end, from) !== side(start, end, to);
}

/** A line of water as an outline: down its left side and back up its right one. */
function outlineOfLine(points: WorldPoint[], widthMetres: number): WorldPoint[] {
  const sideAt = (index: number, sideways: number): WorldPoint => {
    const [before, after] = [points[Math.max(0, index - 1)], points[Math.min(points.length - 1, index + 1)]];
    const length = Math.hypot(after.x - before.x, after.z - before.z) || 1;
    return { x: points[index].x - ((after.z - before.z) / length) * sideways, z: points[index].z + ((after.x - before.x) / length) * sideways };
  };
  return [...points.map((_, index) => sideAt(index, -widthMetres / 2)), ...points.map((_, index) => sideAt(index, widthMetres / 2)).reverse()];
}

/** Without `level` and `levels` it works them out itself, which needs the land all along the water: the map builder does, and writes them down for the game. */
export type WaterOfLand = Pick<OuterLand, 'water' | 'waterLines' | 'causeways'>;

export class Waterways {
  private readonly squares = new Map<number, Square>();
  /** Where the nala of the detailed map ends and its water carries on in here. */
  private readonly nalaEnds: { ends: WorldPoint[]; belowLandMetres: number } | null = null;
  /** The outlines that are in already: a river that touches several districts comes with each of them. */
  private readonly knownOutlines = new Set<string>();
  /** Of each line of water that was joined on without levels, the points it was looked at and how high the water stands there. */
  readonly workedOutLines: Array<{ points: WorldPoint[]; levelsMetres: number[] }> = [];

  constructor(
    /** The land as if there were no water. */
    private readonly dryLand: HeightNet,
    /** How high wide water stands (landHeights.ts). */
    private readonly levels: HeightNet,
    detailedNala: Nala | null,
  ) {
    if (detailedNala) {
      const points = pointsFromFlat(detailedNala.centreLine);
      this.nalaEnds = { ends: [points[0], points.at(-1)!], belowLandMetres: detailedNala.waterSurfaceBelowGroundMetres };
    }
  }

  join(land: WaterOfLand): void {
    for (const { outline, level } of land.water) {
      const key = `${outline.length} ${outline.slice(0, 6)}`;
      if (this.knownOutlines.has(key)) continue;
      this.knownOutlines.add(key);
      this.addOutline(pointsFromFlat(unpackLine(outline, MAP_CENTRE)), level === undefined ? undefined : level / 100);
    }
    for (const { line, width, isNala = false, levels } of land.waterLines) this.addLine(pointsFromFlat(unpackLine(line, MAP_CENTRE)), toMetres(width), isNala, levels?.map((level) => level / 100));
    for (const { line, width } of land.causeways) {
      const points = pointsFromFlat(unpackLine(line, MAP_CENTRE));
      const halfWidthMetres = toMetres(width) / 2;
      points.slice(1).forEach((end, index) => {
        const start = points[index];
        for (const square of this.squaresAround([start, end], halfWidthMetres + rules.causewaySideMetres)) square.causeways.push({ start, end, halfWidthMetres });
      });
    }
  }

  private *squaresAround(points: WorldPoint[], reachMetres: number): Generator<Square> {
    const [xs, zs] = [points.map(({ x }) => x), points.map(({ z }) => z)];
    for (let column = Math.floor((Math.min(...xs) - reachMetres) / SQUARE_METRES); column <= Math.floor((Math.max(...xs) + reachMetres) / SQUARE_METRES); column++) {
      for (let row = Math.floor((Math.min(...zs) - reachMetres) / SQUARE_METRES); row <= Math.floor((Math.max(...zs) + reachMetres) / SQUARE_METRES); row++) {
        const key = squareKey(column, row);
        let square = this.squares.get(key);
        if (!square) this.squares.set(key, (square = { middle: { x: (column + 0.5) * SQUARE_METRES, z: (row + 0.5) * SQUARE_METRES }, water: [], causeways: [] }));
        yield square;
      }
    }
  }

  /** How wide the banks are, and how far down the water is and how deep: all of it less in narrow water, or the banks would be cliffs. */
  private static shapeOf(isNala: boolean, widthMetres: number): { bankMetres: number; belowLandMetres: number; deepestMetres: number } {
    const usual = isNala ? rules.nala : rules.open;
    const bankMetres = Math.min(usual.bankMetres, widthMetres * rules.bankAtMostShareOfWidth);
    const share = bankMetres / usual.bankMetres;
    return { bankMetres, belowLandMetres: usual.belowLandMetres * share, deepestMetres: usual.deepestMetres * share };
  }

  /** How high the water of a pond stands, or undefined for bigger water, which follows the land. */
  pondLevel(corners: WorldPoint[]): number | undefined {
    const { minX, maxX, minZ, maxZ } = boxAround(corners);
    if (Math.hypot(maxX - minX, maxZ - minZ) > rules.pondsAtMostMetres) return undefined;
    return Math.min(...corners.map(({ x, z }) => this.dryLand.at(x, z))) - Waterways.shapeOf(false, Math.sqrt(polygonArea(corners))).belowLandMetres;
  }

  private addOutline(corners: WorldPoint[], levelMetres = this.pondLevel(corners)): void {
    const { bankMetres, deepestMetres } = Waterways.shapeOf(false, Math.sqrt(polygonArea(corners)));
    const edges = corners.map((start, index): Edge => ({ start, end: corners[(index + 1) % corners.length] }));
    this.addWater({ isNala: false, reachMetres: REACH_METRES, bankMetres, deepestMetres, ...(levelMetres === undefined ? {} : { levelMetres }) }, edges);
  }

  private addLine(line: WorldPoint[], widthMetres: number, isNala: boolean, knownLevelsMetres?: number[]): void {
    const { belowLandMetres, ...shape } = Waterways.shapeOf(isNala, widthMetres);
    // The water does not follow every bump of the land along it: its level is that of the land some way up and down the line, blended.
    const points = knownLevelsMetres ? line : withPointsEvery(line, rules.lineLevels.everyMetres);
    const corners = outlineOfLine(points, widthMetres);
    const levelsMetres = knownLevelsMetres ?? this.levelsAlong(points, corners, belowLandMetres, isNala);
    if (!knownLevelsMetres) this.workedOutLines.push({ points, levelsMetres });
    const levelAtCorner = [...levelsMetres, ...[...levelsMetres].reverse()];
    const edges = corners.map((start, index): Edge => {
      const next = (index + 1) % corners.length;
      return { start, end: corners[next], isOpenEnd: next % points.length === 0, levelsMetres: { start: levelAtCorner[index], end: levelAtCorner[next] } };
    });
    this.addWater({ isNala, reachMetres: Math.max(REACH_METRES, widthMetres), ...shape }, edges);
  }

  private levelsAlong(points: WorldPoint[], corners: WorldPoint[], belowLandMetres: number, isNala: boolean): number[] {
    // Of the two banks the lower one counts, or the water would stand above it.
    const landMetres = points.map((_, index) => Math.min(...[corners[index], corners[corners.length - 1 - index]].map(({ x, z }) => this.dryLand.at(x, z))));
    const reach = Math.round(rules.lineLevels.blendMetres / rules.lineLevels.everyMetres);
    return points.map((point, index) => {
      const nearby = landMetres.slice(Math.max(0, index - reach), index + reach + 1);
      // In a dip it goes down with the land, or it would stand above its banks.
      const levelMetres = Math.min(landMetres[index], nearby.reduce((sum, metres) => sum + metres, 0) / nearby.length) - belowLandMetres;
      if (!isNala || !this.nalaEnds) return levelMetres;
      const metresAway = Math.min(...this.nalaEnds.ends.map((end) => Math.hypot(end.x - point.x, end.z - point.z)));
      const levelAtNala = landMetres[index] - this.nalaEnds.belowLandMetres;
      return levelAtNala + (levelMetres - levelAtNala) * easeInOut(metresAway / rules.meetsNalaOverMetres);
    });
  }

  private addWater(body: WaterBody, edges: Edge[]): void {
    const here = new Map<Square, WaterHere>();
    for (const edge of edges) {
      for (const square of this.squaresAround([edge.start, edge.end], body.reachMetres)) {
        if (!here.has(square)) here.set(square, { body, edges: [], isMiddleInside: false });
        here.get(square)!.edges.push(edge);
      }
    }
    // Row by row from the west: every edge that passes south or north of the middles turns outside into inside and back.
    const rows = new Map<number, number[]>();
    for (const { start, end } of edges) {
      const [upper, lower] = start.z < end.z ? [start, end] : [end, start];
      for (let row = Math.ceil(upper.z / SQUARE_METRES - 0.5); (row + 0.5) * SQUARE_METRES < lower.z; row++) {
        const z = (row + 0.5) * SQUARE_METRES;
        if (z < upper.z) continue;
        rows.set(row, [...(rows.get(row) ?? []), upper.x + ((lower.x - upper.x) * (z - upper.z)) / (lower.z - upper.z)]);
      }
    }
    for (const [row, crossings] of rows) {
      crossings.sort((one, other) => one - other);
      for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
        for (let column = Math.ceil(crossings[pair] / SQUARE_METRES - 0.5); (column + 0.5) * SQUARE_METRES < crossings[pair + 1]; column++) {
          const middle = { x: (column + 0.5) * SQUARE_METRES, z: (row + 0.5) * SQUARE_METRES };
          const [square] = this.squaresAround([middle], 0);
          if (!here.has(square)) here.set(square, { body, edges: [], isMiddleInside: true });
          here.get(square)!.isMiddleInside = true;
        }
      }
    }
    for (const [square, water] of here) square.water.push(water);
  }

  private squareAt(x: number, z: number): Square | undefined {
    return this.squares.get(squareKey(Math.floor(x / SQUARE_METRES), Math.floor(z / SQUARE_METRES)));
  }

  /** How far a spot is from the edge of a body of water, whether it is in it, and how high the water stands there. */
  private lookAt({ body, edges, isMiddleInside }: WaterHere, middle: WorldPoint, x: number, z: number): { isInside: boolean; metresToEdge: number; levelMetres: number } {
    const spot = { x, z };
    let isInside = isMiddleInside;
    let metresToEdge = body.reachMetres;
    let nearest: Edge | null = null;
    for (const edge of edges) {
      if (crosses(middle, spot, edge)) isInside = !isInside;
      if (edge.isOpenEnd) continue;
      const metres = distanceToSegment(x, z, edge.start, edge.end);
      if (metres >= metresToEdge) continue;
      metresToEdge = metres;
      nearest = edge;
    }
    return { isInside, metresToEdge, levelMetres: body.levelMetres ?? (nearest?.levelsMetres && Waterways.levelBeside(nearest, nearest.levelsMetres, x, z)) ?? this.levels.at(x, z) - rules.open.belowLandMetres };
  }

  private static levelBeside({ start, end }: Edge, levels: { start: number; end: number }, x: number, z: number): number {
    const nearest = nearestPointOnSegment(x, z, start, end);
    const share = Math.hypot(nearest.x - start.x, nearest.z - start.z) / (Math.hypot(end.x - start.x, end.z - start.z) || 1);
    return levels.start + (levels.end - levels.start) * share;
  }

  /** From 0 to 1, differing from place to place in soft bends. */
  private static raggedAt(x: number, z: number): number {
    const [along, across] = [(x / rules.raggedEveryMetres) * Math.PI * 2, (z / rules.raggedEveryMetres) * Math.PI * 2];
    return 0.5 + 0.25 * (Math.sin(along + 1.7 * Math.sin(across * 0.65)) + Math.sin(across + 1.3 * Math.sin(along * 0.85)));
  }

  /** How high the water stands in or right beside a nala, or in or beside all other water. */
  levelAt(x: number, z: number, isNala: boolean): number {
    const square = this.squareAt(x, z);
    let [nearestMetres, levelMetres] = [Infinity, this.levels.at(x, z) - rules.open.belowLandMetres];
    for (const water of square?.water ?? []) {
      if (water.body.isNala !== isNala) continue;
      const here = this.lookAt(water, square!.middle, x, z);
      const metresAway = here.isInside ? 0 : here.metresToEdge;
      if (metresAway < nearestMetres) [nearestMetres, levelMetres] = [metresAway, here.levelMetres];
    }
    return levelMetres;
  }

  /** The water a spot is in, or null: on dry land, and on a road that crosses it on a bank of earth. */
  at(x: number, z: number, dryLandMetres: number): WaterAt | null {
    const square = this.squareAt(x, z);
    if (!square) return null;
    let deepest: WaterAt | null = null;
    for (const water of square.water) {
      const { isInside, metresToEdge, levelMetres } = this.lookAt(water, square.middle, x, z);
      if (!isInside) continue;
      const { isNala, bankMetres, deepestMetres } = water.body;
      const raggedMetres = Math.min(rules.raggedMetres, bankMetres / 2) * Waterways.raggedAt(x, z);
      const shareDown = easeInOut((metresToEdge - raggedMetres) / bankMetres);
      const bedMetres = dryLandMetres + Math.min(0, levelMetres - deepestMetres - dryLandMetres) * shareDown;
      if (!deepest || bedMetres < deepest.bedMetres) deepest = { isNala, levelMetres, bedMetres };
    }
    if (!deepest) return null;
    for (const { start, end, halfWidthMetres } of square.causeways) {
      const shareOfCauseway = 1 - easeInOut((distanceToSegment(x, z, start, end) - halfWidthMetres) / rules.causewaySideMetres);
      deepest.bedMetres = Math.max(deepest.bedMetres, deepest.bedMetres + (dryLandMetres - deepest.bedMetres) * shareOfCauseway);
    }
    return deepest;
  }

  /** Whether there may be a bank, of the water or of a road across it, within `radiusMetres` of a spot. */
  isBankNear(x: number, z: number, radiusMetres: number): boolean {
    for (let column = Math.floor((x - radiusMetres) / SQUARE_METRES); column <= Math.floor((x + radiusMetres) / SQUARE_METRES); column++) {
      for (let row = Math.floor((z - radiusMetres) / SQUARE_METRES); row <= Math.floor((z + radiusMetres) / SQUARE_METRES); row++) {
        const square = this.squares.get(squareKey(column, row));
        if (!square) continue;
        if (radiusMetres > SQUARE_METRES && square.water.length > 0) return true;
        if (square.causeways.some(({ start, end, halfWidthMetres }) => distanceToSegment(x, z, start, end) < radiusMetres + halfWidthMetres + rules.causewaySideMetres)) return true;
        for (const { edges } of square.water) if (edges.some(({ start, end }) => distanceToSegment(x, z, start, end) < radiusMetres + REACH_METRES)) return true;
      }
    }
    return false;
  }

  /** Whether water that can be seen from afar, more than a drain, lies in a box. */
  hasOpenWaterIn({ minX, maxX, minZ, maxZ }: Bounds): boolean {
    for (let column = Math.floor(minX / SQUARE_METRES); column <= Math.floor(maxX / SQUARE_METRES); column++) {
      for (let row = Math.floor(minZ / SQUARE_METRES); row <= Math.floor(maxZ / SQUARE_METRES); row++) {
        if (this.squares.get(squareKey(column, row))?.water.some(({ body }) => body.bankMetres >= rules.nala.bankMetres)) return true;
      }
    }
    return false;
  }
}
