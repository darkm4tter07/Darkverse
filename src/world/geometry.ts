// Small 2D geometry helpers shared by the map tools and the layout view. Points are world metres (x east, z south).

import type { WorldPoint } from './projection';
import { directionOfHeading } from './viewAngles';

export function isInsidePolygon(x: number, z: number, polygon: WorldPoint[]): boolean {
  // Ray casting: count how many edges a ray going east from the point crosses.
  let inside = false;
  for (let current = 0, previous = polygon.length - 1; current < polygon.length; previous = current++) {
    const a = polygon[current];
    const b = polygon[previous];
    const crossesRow = a.z > z !== b.z > z;
    if (crossesRow && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

/** The point of the segment that lies closest to (x, z). */
export function nearestPointOnSegment(x: number, z: number, start: WorldPoint, end: WorldPoint): WorldPoint {
  const segmentX = end.x - start.x;
  const segmentZ = end.z - start.z;
  const lengthSquared = segmentX * segmentX + segmentZ * segmentZ;
  const along = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((x - start.x) * segmentX + (z - start.z) * segmentZ) / lengthSquared));
  return { x: start.x + along * segmentX, z: start.z + along * segmentZ };
}

export function distanceToSegment(x: number, z: number, start: WorldPoint, end: WorldPoint): number {
  const nearest = nearestPointOnSegment(x, z, start, end);
  return Math.hypot(x - nearest.x, z - nearest.z);
}

export function centreOf(points: WorldPoint[]): WorldPoint {
  const sum = points.reduce((total, point) => ({ x: total.x + point.x, z: total.z + point.z }), { x: 0, z: 0 });
  return { x: sum.x / points.length, z: sum.z / points.length };
}

/** Area in square metres; the sign is dropped. */
export function polygonArea(points: WorldPoint[]): number {
  let doubledArea = 0;
  for (let index = 0; index < points.length; index++) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    doubledArea += current.x * next.z - next.x * current.z;
  }
  return Math.abs(doubledArea / 2);
}

/** True when segments a–b and c–d cross each other (touching at an end doesn't count). */
export function segmentsCross(a: WorldPoint, b: WorldPoint, c: WorldPoint, d: WorldPoint): boolean {
  const side = (p: WorldPoint, q: WorldPoint, r: WorldPoint) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  const abC = side(a, b, c);
  const abD = side(a, b, d);
  const cdA = side(c, d, a);
  const cdB = side(c, d, b);
  return abC * abD < 0 && cdA * cdB < 0;
}

/**
 * The part of `subject` (any polygon) that lies inside `window` (a convex polygon, such
 * as a plot rectangle). Sutherland–Hodgman clipping: cut the subject by each window edge in turn.
 */
export function clipToConvexWindow(subject: WorldPoint[], window: WorldPoint[]): WorldPoint[] {
  // Which side counts as "inside" an edge depends on which way round the window's corners go.
  let windowTurn = 0;
  for (let index = 0; index < window.length; index++) {
    const current = window[index];
    const next = window[(index + 1) % window.length];
    windowTurn += current.x * next.z - next.x * current.z;
  }
  const insideSign = Math.sign(windowTurn);
  const isInside = (point: WorldPoint, edgeStart: WorldPoint, edgeEnd: WorldPoint) =>
    insideSign * ((edgeEnd.x - edgeStart.x) * (point.z - edgeStart.z) - (edgeEnd.z - edgeStart.z) * (point.x - edgeStart.x)) >= 0;
  const crossing = (from: WorldPoint, to: WorldPoint, edgeStart: WorldPoint, edgeEnd: WorldPoint): WorldPoint => {
    const lineX = to.x - from.x;
    const lineZ = to.z - from.z;
    const edgeX = edgeEnd.x - edgeStart.x;
    const edgeZ = edgeEnd.z - edgeStart.z;
    const along = ((edgeStart.x - from.x) * edgeZ - (edgeStart.z - from.z) * edgeX) / (lineX * edgeZ - lineZ * edgeX);
    return { x: from.x + along * lineX, z: from.z + along * lineZ };
  };

  let clipped = subject;
  for (let index = 0; index < window.length && clipped.length > 0; index++) {
    const edgeStart = window[index];
    const edgeEnd = window[(index + 1) % window.length];
    const input = clipped;
    clipped = [];
    for (let corner = 0; corner < input.length; corner++) {
      const current = input[corner];
      const previous = input[(corner + input.length - 1) % input.length];
      if (isInside(current, edgeStart, edgeEnd)) {
        if (!isInside(previous, edgeStart, edgeEnd)) clipped.push(crossing(previous, current, edgeStart, edgeEnd));
        clipped.push(current);
      } else if (isInside(previous, edgeStart, edgeEnd)) {
        clipped.push(crossing(previous, current, edgeStart, edgeEnd));
      }
    }
  }
  return clipped;
}

/** True when every corner turns the same way, i.e. the shape has no dents. */
export function isConvex(points: WorldPoint[]): boolean {
  let turnSign = 0;
  for (let index = 0; index < points.length; index++) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    const c = points[(index + 2) % points.length];
    const turn = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
    if (Math.abs(turn) < 1e-9) continue;
    if (turnSign === 0) turnSign = Math.sign(turn);
    else if (Math.sign(turn) !== turnSign) return false;
  }
  return true;
}

/** True when the upright boxes around two shapes overlap. */
function boxesMeet(first: WorldPoint[], second: WorldPoint[]): boolean {
  const boxOf = (points: WorldPoint[]) => {
    const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (const { x, z } of points) {
      if (x < box.minX) box.minX = x;
      if (x > box.maxX) box.maxX = x;
      if (z < box.minZ) box.minZ = z;
      if (z > box.maxZ) box.maxZ = z;
    }
    return box;
  };
  const [one, other] = [boxOf(first), boxOf(second)];
  return one.minX < other.maxX && one.maxX > other.minX && one.minZ < other.maxZ && one.maxZ > other.minZ;
}

/** The outline of a string pulled tight around these points (their convex hull). */
export function outlineAround(points: WorldPoint[]): WorldPoint[] {
  const leftToRight = [...points].sort((one, other) => one.x - other.x || one.z - other.z);
  /** One side of the outline: a corner that would bend it inwards is dropped again. */
  const sideThrough = (along: WorldPoint[]): WorldPoint[] => {
    const side: WorldPoint[] = [];
    for (const point of along) {
      while (side.length >= 2) {
        const [before, last] = side.slice(-2);
        if ((last.x - before.x) * (point.z - before.z) - (last.z - before.z) * (point.x - before.x) > 0) break;
        side.pop();
      }
      side.push(point);
    }
    // Its last corner is the first one of the other side.
    return side.slice(0, -1);
  };
  return [...sideThrough(leftToRight), ...sideThrough(leftToRight.reverse())];
}

/** How many square metres two polygons share. `window` must be convex. */
export function overlapArea(polygon: WorldPoint[], window: WorldPoint[]): number {
  // Most pairs asked about do not even come near each other; cutting shapes up is the slow part.
  if (!boxesMeet(polygon, window)) return 0;
  const shared = clipToConvexWindow(polygon, window);
  return shared.length < 3 ? 0 : polygonArea(shared);
}

/** [x, z, x, z, ...] → points, the shape used in the map files. */
export function pointsFromFlat(flat: number[]): WorldPoint[] {
  const points: WorldPoint[] = [];
  for (let index = 0; index < flat.length; index += 2) points.push({ x: flat[index], z: flat[index + 1] });
  return points;
}

export function roundToDecimetre(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Points → [x, z, x, z, ...], rounded to 10 cm to keep the map files small. */
export function flatten(points: WorldPoint[]): number[] {
  return points.flatMap((point) => [roundToDecimetre(point.x), roundToDecimetre(point.z)]);
}

/** A rectangle on the ground, `length` along the heading and `width` across it. */
export function rectangle(centre: WorldPoint, headingDegrees: number, length: number, width: number): WorldPoint[] {
  const along = directionOfHeading(headingDegrees);
  const across = { x: -along.z, z: along.x };
  return [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ].map(([alongSign, acrossSign]) => ({
    x: centre.x + (along.x * length * alongSign + across.x * width * acrossSign) / 2,
    z: centre.z + (along.z * length * alongSign + across.z * width * acrossSign) / 2,
  }));
}

export interface Box {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** The box around an outline, to tell quickly what is out of reach. */
export function boxAround(outline: WorldPoint[]): Box {
  const xs = outline.map((point) => point.x);
  const zs = outline.map((point) => point.z);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}

// The map cut into squares, to look only at what is close by. Not a game decision.
const SQUARE_METRES = 8;
// One number for a square, which is quicker to look up than a text. The map is far smaller than a million squares.
const squareNumber = (column: number, row: number) => column * 1_000_000 + row;
export const squareAt = (x: number, z: number): number => squareNumber(Math.floor(x / SQUARE_METRES), Math.floor(z / SQUARE_METRES));
/** Every square that a box touches. */
export function* squaresIn(minX: number, maxX: number, minZ: number, maxZ: number): Generator<number> {
  for (let column = Math.floor(minX / SQUARE_METRES); column <= Math.floor(maxX / SQUARE_METRES); column++) {
    for (let row = Math.floor(minZ / SQUARE_METRES); row <= Math.floor(maxZ / SQUARE_METRES); row++) yield squareNumber(column, row);
  }
}

/** How far a spot is from a line given as flat [x, z, ...]. */
export function metresToLine({ x, z }: WorldPoint, points: number[]): number {
  let nearestMetres = Infinity;
  for (let index = 0; index + 3 < points.length; index += 2) {
    nearestMetres = Math.min(nearestMetres, distanceToSegment(x, z, { x: points[index], z: points[index + 1] }, { x: points[index + 2], z: points[index + 3] }));
  }
  return nearestMetres;
}

/** Goes from 0 to 1 as `share` does, but starts and ends gently: a bank's shoulder and foot are rounded, not creased. */
export function easeInOut(share: number): number {
  const clamped = Math.max(0, Math.min(1, share));
  return clamped * clamped * (3 - 2 * clamped);
}

/** Turns a line into one with a point every few metres, where heights can change. */
export function withPointsEvery(line: WorldPoint[], everyMetres: number): WorldPoint[] {
  return line.flatMap((start, index) => {
    const end = line[index + 1];
    if (!end) return [start];
    const pieceCount = Math.max(1, Math.ceil(Math.hypot(end.x - start.x, end.z - start.z) / everyMetres));
    return Array.from({ length: pieceCount }, (_, piece) => ({ x: start.x + ((end.x - start.x) * piece) / pieceCount, z: start.z + ((end.z - start.z) * piece) / pieceCount }));
  });
}
