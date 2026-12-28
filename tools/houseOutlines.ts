// Two corrections to house outlines, used by the map builder: a house never stands on a road, and
// houses side by side share a wall. Open outlines are a metre or two off, which leaves both wrong.

import { clipToConvexWindow, distanceToSegment, isConvex, isInsidePolygon, overlapArea, polygonArea, segmentsCross } from '../src/world/geometry';
import type { WorldPoint } from '../src/world/projection';

export interface RoadStretch {
  start: WorldPoint;
  end: WorldPoint;
  halfWidth: number;
}

const roundToCentimetre = (value: number) => Math.round(value * 100) / 100;

/** Leaves out corners that lie on top of the one before, or in the middle of a straight wall. */
function withoutNeedlessCorners(outline: WorldPoint[]): WorldPoint[] {
  const SAME_SPOT_METRES = 0.05;
  const apart = outline.filter((corner, index) => {
    const before = outline[(index + outline.length - 1) % outline.length];
    return Math.hypot(corner.x - before.x, corner.z - before.z) > SAME_SPOT_METRES;
  });
  return apart.filter((corner, index) => {
    const before = apart[(index + apart.length - 1) % apart.length];
    const after = apart[(index + 1) % apart.length];
    return distanceToSegment(corner.x, corner.z, before, after) > SAME_SPOT_METRES / 2;
  });
}

/** True when two walls of an outline cross each other. */
export function isTwisted(outline: WorldPoint[]): boolean {
  return outline.some((start, first) => outline.some((other, second) => second > first && segmentsCross(start, outline[(first + 1) % outline.length], other, outline[(second + 1) % outline.length])));
}

/** Everything on one side of a line, as a square big enough for any house: `through` is on its edge, `towards` points into it. */
function halfPlane(through: WorldPoint, towards: WorldPoint): WorldPoint[] {
  const FAR_METRES = 500;
  const along = { x: -towards.z, z: towards.x };
  const cornerAt = (alongMetres: number, inMetres: number) => ({ x: through.x + along.x * alongMetres + towards.x * inMetres, z: through.z + along.z * alongMetres + towards.z * inMetres });
  return [cornerAt(-FAR_METRES, 0), cornerAt(FAR_METRES, 0), cornerAt(FAR_METRES, FAR_METRES * 2), cornerAt(-FAR_METRES, FAR_METRES * 2)];
}

/**
 * Cuts a house back until it stands `clearMetres` away from every road given. Each cut is a straight one, along the
 * side of the road (or past its end) that leaves the most of the house.
 */
export function trimOffRoads(outline: WorldPoint[], roads: RoadStretch[], clearMetres: number): WorldPoint[] {
  const TOUCHES_SQUARE_METRES = 0.02;
  let trimmed = outline;
  for (const { start, end, halfWidth } of roads) {
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    if (length === 0) continue;
    const along = { x: (end.x - start.x) / length, z: (end.z - start.z) / length };
    const across = { x: -along.z, z: along.x };
    const reach = halfWidth + clearMetres;
    const beside = (from: WorldPoint, direction: WorldPoint, metres: number) => ({ x: from.x + direction.x * metres, z: from.z + direction.z * metres });
    const surface = [beside(start, across, reach), beside(end, across, reach), beside(end, across, -reach), beside(start, across, -reach)];
    if (trimmed.length < 3 || overlapArea(trimmed, surface) < TOUCHES_SQUARE_METRES) continue;
    const back = { x: -along.x, z: -along.z };
    const otherSide = { x: -across.x, z: -across.z };
    const cuts = [
      halfPlane(beside(start, across, reach), across),
      halfPlane(beside(start, otherSide, reach), otherSide),
      halfPlane(beside(start, back, reach), back),
      halfPlane(beside(end, along, reach), along),
    ].map((side) => clipToConvexWindow(trimmed, side));
    trimmed = cuts.reduce((most, cut) => (polygonArea(cut) > polygonArea(most) ? cut : most));
  }
  return trimmed === outline ? outline : withoutNeedlessCorners(trimmed.map(({ x, z }) => ({ x: roundToCentimetre(x), z: roundToCentimetre(z) })));
}

/** The ground a straight piece of road covers. */
export function roadRectangle(start: WorldPoint, end: WorldPoint, halfWidth: number): WorldPoint[] {
  const length = Math.hypot(end.x - start.x, end.z - start.z) || 1;
  const side = { x: (-(end.z - start.z) / length) * halfWidth, z: ((end.x - start.x) / length) * halfWidth };
  return [
    { x: start.x + side.x, z: start.z + side.z },
    { x: end.x + side.x, z: end.z + side.z },
    { x: end.x - side.x, z: end.z - side.z },
    { x: start.x - side.x, z: start.z - side.z },
  ];
}

/** A piece of ground with an outline: a house whose walls may move, or an empty plot, which stays as it is. */
export interface Plot {
  outline: WorldPoint[];
  mayGrow: boolean;
  /** The corner where the front wall starts, kept up to date when corners are added; null when there is no front. */
  frontEdge: number | null;
}

function boxAround(outline: WorldPoint[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const xs = outline.map((corner) => corner.x);
  const zs = outline.map((corner) => corner.z);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}

/** Outlines by where they are, so each is only compared with its neighbours. */
class Neighbourhood {
  private readonly plotsByCell = new Map<string, Set<Plot>>();
  constructor(private readonly reachMetres: number) {}

  private visitCells(outline: WorldPoint[], visit: (key: string) => void): void {
    const CELL_METRES = 15;
    const { minX, maxX, minZ, maxZ } = boxAround(outline);
    for (let column = Math.floor((minX - this.reachMetres) / CELL_METRES); column <= Math.floor((maxX + this.reachMetres) / CELL_METRES); column++) {
      for (let row = Math.floor((minZ - this.reachMetres) / CELL_METRES); row <= Math.floor((maxZ + this.reachMetres) / CELL_METRES); row++) visit(`${column},${row}`);
    }
  }

  add(plot: Plot): void {
    this.visitCells(plot.outline, (key) => {
      if (!this.plotsByCell.has(key)) this.plotsByCell.set(key, new Set());
      this.plotsByCell.get(key)!.add(plot);
    });
  }

  near(plot: Plot): Plot[] {
    const found = new Set<Plot>();
    this.visitCells(plot.outline, (key) => this.plotsByCell.get(key)?.forEach((other) => found.add(other)));
    found.delete(plot);
    return [...found];
  }
}

/** How far along a ray (from `from`, one metre a step in `direction`) it meets a wall; Infinity if never. */
function metresToWall(from: WorldPoint, direction: WorldPoint, outline: WorldPoint[]): number {
  let nearest = Infinity;
  for (let index = 0; index < outline.length; index++) {
    const start = outline[index];
    const end = outline[(index + 1) % outline.length];
    const wall = { x: end.x - start.x, z: end.z - start.z };
    const turn = direction.x * wall.z - direction.z * wall.x;
    if (Math.abs(turn) < 1e-9) continue;
    const toStart = { x: start.x - from.x, z: start.z - from.z };
    const metres = (toStart.x * wall.z - toStart.z * wall.x) / turn;
    const shareOfWall = (toStart.x * direction.z - toStart.z * direction.x) / turn;
    if (metres > -0.05 && shareOfWall >= 0 && shareOfWall <= 1) nearest = Math.min(nearest, Math.max(0, metres));
  }
  return nearest;
}

/**
 * Moves house walls outwards until they meet the neighbour, wherever the gap is at most `upToMetres` and
 * `isOpenGround` all the way. A wall on a narrow lane moves up to the lane: `lanesNear` gives the lanes at a spot, with
 * the ground kept clear beside them already in their half width. Any other wall stays where it is. Returns how many moved.
 */
export function closeGaps(plots: Plot[], upToMetres: number, isOpenGround: (spot: WorldPoint) => boolean, lanesNear: (spot: WorldPoint) => RoadStretch[]): number {
  const TOUCHING_METRES = 0.03;
  const SHORTEST_WALL_METRES = 0.8;
  // First whole walls move. What is left after that is a wall with several neighbours at different depths: it gets steps.
  const PASSES = 4;
  const SHORTEST_STEP_METRES = 1;
  // A narrow step may only be shallow; a deep one must be wide enough to be a room.
  const DEEP_STEP_METRES = 1;
  const WIDTH_OF_DEEP_STEP_METRES = 2.2;
  // More slant than this looks like a mistake, not like an old wall.
  const MOST_SLANT = 0.12;
  const OVERLAP_PER_METRE_OF_WALL = 0.012;
  const STEPS_FROM_PASS = 2;
  const neighbourhood = new Neighbourhood(upToMetres);
  for (const plot of plots) neighbourhood.add(plot);
  let wallsMoved = 0;

  for (let pass = 0; pass < PASSES; pass++) {
    for (const plot of plots) {
      if (!plot.mayGrow) continue;
      const allNeighbours = neighbourhood.near(plot).map((other) => ({ ...other, ...boxAround(other.outline) }));
      for (let edge = 0; edge < plot.outline.length; edge++) {
        const { outline } = plot;
        const cornerCount = outline.length;
        const [start, end] = [outline[edge], outline[(edge + 1) % cornerCount]];
        const [before, after] = [outline[(edge + cornerCount - 1) % cornerCount], outline[(edge + 2) % cornerCount]];
        const length = Math.hypot(end.x - start.x, end.z - start.z);
        if (length < SHORTEST_WALL_METRES) continue;
        const reach = upToMetres + 0.5;
        const neighbours = allNeighbours.filter(
          (other) => other.minX < Math.max(start.x, end.x) + reach && other.maxX > Math.min(start.x, end.x) - reach && other.minZ < Math.max(start.z, end.z) + reach && other.maxZ > Math.min(start.z, end.z) - reach,
        );
        const along = { x: (end.x - start.x) / length, z: (end.z - start.z) / length };
        let outward = { x: -along.z, z: along.x };
        const middle = { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 };
        if (isInsidePolygon(middle.x + outward.x * 0.05, middle.z + outward.z * 0.05, outline)) outward = { x: -outward.x, z: -outward.z };

        const lanes = lanesNear(middle);
        /** The far side of a lane's edge is as good as a wall. */
        const metresToLane = (from: WorldPoint) => {
          const LOOK_EVERY_METRES = 0.4;
          for (let metres = 0; metres <= upToMetres && lanes.length > 0; metres += LOOK_EVERY_METRES) {
            const spot = { x: from.x + outward.x * metres, z: from.z + outward.z * metres };
            const intoLane = Math.max(...lanes.map((lane) => lane.halfWidth - distanceToSegment(spot.x, spot.z, lane.start, lane.end)));
            if (intoLane >= 0) return Math.max(0, metres - intoLane);
          }
          return Infinity;
        };
        const looks = [0.03, 0.25, 0.5, 0.75, 0.97].map((share) => {
          const from = { x: start.x + (end.x - start.x) * share, z: start.z + (end.z - start.z) * share };
          return { share, metres: Math.min(metresToLane(from), ...neighbours.map((other) => metresToWall(from, outward, other.outline))) };
        });
        // A wall in a notch of its own house would run into the house itself.
        const facesItself = looks.some(({ share }) => {
          const from = { x: start.x + (end.x - start.x) * share + outward.x * 0.06, z: start.z + (end.z - start.z) * share + outward.z * 0.06 };
          return metresToWall(from, outward, outline) <= upToMetres;
        });
        if (facesItself) continue;
        const closest = Math.min(...looks.map((look) => look.metres));
        if (closest > upToMetres || Math.max(...looks.map((look) => Math.min(look.metres, upToMetres))) < TOUCHING_METRES) continue;

        /** The house with this wall moved out by so much at its two ends; its side walls keep their direction. */
        const movedBy = (startMetres: number, endMetres: number): { outline: WorldPoint[]; strip: WorldPoint[]; swept: WorldPoint[][] } => {
          const slide = (corner: WorldPoint, sideWallEnd: WorldPoint, metres: number): WorldPoint => {
            const side = { x: corner.x - sideWallEnd.x, z: corner.z - sideWallEnd.z };
            const sideLength = Math.hypot(side.x, side.z) || 1;
            const outShare = (side.x * outward.x + side.z * outward.z) / sideLength;
            // A side wall that is nearly in line with this one would send the corner far off sideways.
            const direction = Math.abs(outShare) > 0.7 ? { x: side.x / sideLength / outShare, z: side.z / sideLength / outShare } : outward;
            return { x: roundToCentimetre(corner.x + direction.x * metres), z: roundToCentimetre(corner.z + direction.z * metres) };
          };
          const [newStart, newEnd] = [slide(start, before, startMetres), slide(end, after, endMetres)];
          const moved = [...outline];
          moved[edge] = newStart;
          moved[(edge + 1) % cornerCount] = newEnd;
          const strip = [start, end, newEnd, newStart];
          // The walls on either side swing along with their corner, unless they are square to this one.
          return { outline: moved, strip, swept: [strip, [before, start, newStart], [after, end, newEnd]] };
        };
        const fits = ({ outline: movedOutline, strip, swept }: ReturnType<typeof movedBy>) => {
          if (!isConvex(strip) || isTwisted(movedOutline)) return false;
          if (neighbours.some((other) => swept.reduce((sum, ground) => sum + overlapArea(other.outline, ground), 0) > length * OVERLAP_PER_METRE_OF_WALL)) return false;
          // Looked at every half metre over the new ground.
          for (let across = 0; across <= Math.ceil(length / 0.5); across++) {
            const share = across / Math.ceil(length / 0.5);
            const inner = { x: strip[0].x + (strip[1].x - strip[0].x) * share, z: strip[0].z + (strip[1].z - strip[0].z) * share };
            const outer = { x: strip[3].x + (strip[2].x - strip[3].x) * share, z: strip[3].z + (strip[2].z - strip[3].z) * share };
            const outMetres = Math.hypot(outer.x - inner.x, outer.z - inner.z);
            for (let out = 0; out <= Math.ceil(outMetres / 0.5); out++) {
              const outShare = out / Math.max(1, Math.ceil(outMetres / 0.5));
              if (!isOpenGround({ x: inner.x + (outer.x - inner.x) * outShare, z: inner.z + (outer.z - inner.z) * outShare })) return false;
            }
          }
          return true;
        };

        const attempts: Array<[number, number]> = [];
        if (looks.every((look) => look.metres <= upToMetres)) {
          // The neighbour's wall may run at a slight angle: each end goes as far as it can by itself.
          const [first, last] = [looks[0], looks[looks.length - 1]];
          const slope = (last.metres - first.metres) / (last.share - first.share);
          if (Math.abs(slope) <= MOST_SLANT * length) attempts.push([Math.max(0, first.metres - slope * first.share), Math.max(0, last.metres + slope * (1 - last.share))]);
        }
        attempts.push([closest, closest]);
        if (pass < STEPS_FROM_PASS) attempts.push([closest * 0.6, closest * 0.6]);
        const moved = attempts.filter((metres) => Math.max(...metres) >= TOUCHING_METRES).map((metres) => movedBy(...metres)).find(fits);
        if (!moved) {
          // A front stays one straight wall: its windows and shops need the length.
          if (pass < STEPS_FROM_PASS || edge === plot.frontEdge) continue;
          const spotAt = (alongMetres: number, outMetres: number) => ({ x: roundToCentimetre(start.x + along.x * alongMetres + outward.x * outMetres), z: roundToCentimetre(start.z + along.z * alongMetres + outward.z * outMetres) });
          const metresOutAt = (alongMetres: number) => {
            const from = { x: start.x + along.x * alongMetres, z: start.z + along.z * alongMetres };
            const metres = Math.min(metresToLane(from), ...neighbours.map((other) => metresToWall(from, outward, other.outline)));
            return metres <= upToMetres ? metres : 0;
          };
          // The wall can only change depth where a neighbour has a corner.
          const cornersAlong = neighbours
            .flatMap((other) => other.outline)
            .map((corner) => ({ alongMetres: (corner.x - start.x) * along.x + (corner.z - start.z) * along.z, outMetres: (corner.x - start.x) * outward.x + (corner.z - start.z) * outward.z }))
            .filter(({ alongMetres, outMetres }) => alongMetres > SHORTEST_STEP_METRES && alongMetres < length - SHORTEST_STEP_METRES && outMetres > -0.1 && outMetres <= upToMetres + 0.1)
            .map(({ alongMetres }) => alongMetres)
            .sort((first, second) => first - second);
          const stops = [0];
          for (const stop of cornersAlong) if (stop - stops[stops.length - 1] >= SHORTEST_STEP_METRES) stops.push(stop);
          stops.push(length);
          const steps = stops.slice(1).flatMap((to, index) => {
            const from = stops[index];
            const depths = [from + 0.02, (from + to) / 2, to - 0.02].map(metresOutAt);
            const isSlanted = Math.abs(depths[2] - depths[0]) <= MOST_SLANT * (to - from);
            const [outAtFrom, outAtTo] = isSlanted ? [depths[0], depths[2]] : [Math.min(...depths), Math.min(...depths)];
            const piece = [spotAt(from, 0), spotAt(to, 0), spotAt(to, outAtTo), spotAt(from, outAtFrom)];
            const isTooNarrow = Math.max(outAtFrom, outAtTo) > DEEP_STEP_METRES && to - from < WIDTH_OF_DEEP_STEP_METRES;
            const isEmpty = isTooNarrow || polygonArea(piece) < (to - from) * TOUCHING_METRES;
            return isEmpty || !fits({ outline: [], strip: piece, swept: [piece] }) ? [piece[0], piece[1]] : [piece[3], piece[2]];
          });
          const isSame = steps.every((corner) => distanceToSegment(corner.x, corner.z, start, end) < TOUCHING_METRES);
          if (isSame) continue;
          const corners = [start, ...steps, end];
          const stepped: WorldPoint[] = [];
          corners.forEach((corner, index) => {
            const isEnd = index === 0 || index === corners.length - 1;
            // Corners on one spot, or in the middle of a straight wall, would only cut the wall into bits too short for a window.
            if (isEnd || distanceToSegment(corner.x, corner.z, stepped[stepped.length - 1], corners[index + 1]) > TOUCHING_METRES) stepped.push(corner);
          });
          // The last wall runs back to the first corner, so there the numbering moves up by one.
          const isLastWall = edge === cornerCount - 1;
          const newOutline = isLastWall ? [...outline.slice(1, -1), ...stepped] : [...outline.slice(0, edge), ...stepped, ...outline.slice(edge + 2)];
          if (isTwisted(newOutline)) continue;
          const cornersAdded = newOutline.length - cornerCount;
          if (plot.frontEdge !== null) {
            if (isLastWall) plot.frontEdge = plot.frontEdge === 0 ? newOutline.length - 1 : plot.frontEdge - 1;
            else if (plot.frontEdge > edge) plot.frontEdge += cornersAdded;
          }
          plot.outline = newOutline;
          neighbourhood.add(plot);
          wallsMoved++;
          edge += cornersAdded;
          continue;
        }
        plot.outline = moved.outline;
        neighbourhood.add(plot);
        wallsMoved++;
      }
    }
  }
  return wallsMoved;
}

/** How much ground two houses both claim. Exact when either is a plain convex shape, else counted on a fine grid. */
function sharedSquareMetres(first: WorldPoint[], second: WorldPoint[]): number {
  const [one, other] = [boxAround(first), boxAround(second)];
  const shared = { minX: Math.max(one.minX, other.minX), maxX: Math.min(one.maxX, other.maxX), minZ: Math.max(one.minZ, other.minZ), maxZ: Math.min(one.maxZ, other.maxZ) };
  if (shared.minX >= shared.maxX || shared.minZ >= shared.maxZ) return 0;
  if (isConvex(second)) return overlapArea(first, second);
  if (isConvex(first)) return overlapArea(second, first);
  const STEP_METRES = 0.25;
  let squareMetres = 0;
  for (let x = shared.minX + STEP_METRES / 2; x < shared.maxX; x += STEP_METRES) {
    for (let z = shared.minZ + STEP_METRES / 2; z < shared.maxZ; z += STEP_METRES) {
      if (isInsidePolygon(x, z, first) && isInsidePolygon(x, z, second)) squareMetres += STEP_METRES ** 2;
    }
  }
  return squareMetres;
}

/**
 * Checks the result of closeGaps: a house that came to stand on its neighbour's ground after all goes back to the
 * outline it had before (`plotsBefore`, in the same order). Returns how many did.
 */
export function undoOverlaps(plots: Plot[], plotsBefore: Plot[], mostSquareMetres: number): number {
  const before = new Map(plots.map((plot, index) => [plot, plotsBefore[index]]));
  const neighbourhood = new Neighbourhood(0);
  for (const plot of plots) neighbourhood.add(plot);
  let undone = 0;
  let toCheck = plots;
  while (toCheck.length > 0) {
    const putBack = new Set<Plot>();
    for (const plot of toCheck) {
      for (const other of neighbourhood.near(plot)) {
        if (sharedSquareMetres(plot.outline, other.outline) <= mostSquareMetres) continue;
        for (const house of [plot, other]) {
          if (house.outline === before.get(house)!.outline) continue;
          house.outline = before.get(house)!.outline;
          house.frontEdge = before.get(house)!.frontEdge;
          putBack.add(house);
        }
      }
    }
    undone += putBack.size;
    // A neighbour may since have moved onto the ground that was given up.
    toCheck = [...putBack];
  }
  return undone;
}

/**
 * The same outline without what moving walls leaves behind: corners on top of each other or in the middle of a
 * straight wall, and walls that run in and straight back out again. `frontEdge` still names the same wall afterwards.
 */
export function withoutLeftoverCorners(outline: WorldPoint[], frontEdge: number | null): { outline: WorldPoint[]; frontEdge: number | null } {
  const SAME_SPOT_METRES = 0.05;
  const STRAIGHT_METRES = 0.025;
  const kept = [...outline];
  let front = frontEdge;
  const isNeedless = (index: number): boolean => {
    const corner = kept[index];
    const before = kept[(index + kept.length - 1) % kept.length];
    const after = kept[(index + 1) % kept.length];
    const [cameMetres, goesMetres] = [Math.hypot(corner.x - before.x, corner.z - before.z), Math.hypot(after.x - corner.x, after.z - corner.z)];
    if (cameMetres < SAME_SPOT_METRES || goesMetres < SAME_SPOT_METRES) return cameMetres < SAME_SPOT_METRES;
    if (distanceToSegment(corner.x, corner.z, before, after) < STRAIGHT_METRES) return true;
    // Straight back over the wall it came along: a slit of no width.
    const turnsBack = ((corner.x - before.x) * (after.x - corner.x) + (corner.z - before.z) * (after.z - corner.z)) / (cameMetres * goesMetres) < 0;
    return turnsBack && Math.min(distanceToSegment(before.x, before.z, corner, after), distanceToSegment(after.x, after.z, before, corner)) < STRAIGHT_METRES;
  };
  for (let index = 0; index < kept.length && kept.length > 3; ) {
    if (!isNeedless(index)) {
      index++;
      continue;
    }
    kept.splice(index, 1);
    // The wall that began here now belongs to the corner before it.
    if (front !== null && front >= index) front = front === 0 ? kept.length - 1 : front - 1;
    // Its neighbours may be needless now.
    index = Math.max(0, index - 2);
  }
  return { outline: kept, frontEdge: front };
}
