// Works out how high the roads of the city round the detailed map run. OpenStreetMap says which piece is a bridge and which
// one passes over which (its layer), but not how high. A road goes up only where it really crosses something, stays up
// along the bridge (over water just a little, straight from bank to bank), and comes down no steeper than a real ramp, on the road before the bridge if the bridge is too short.

import { generationRules } from '../src/config/worldConfig';
import type { WorldPoint } from '../src/world/projection';

const { levelMetres, slope, steepestSlope, smoothedTimes, overWater } = generationRules.outerArea.flyovers;

export interface LineWithHeights {
  id: number;
  line: WorldPoint[];
  /** 0 = on the ground, 1 = a bridge over it, 2 = a bridge over that. */
  level: number;
  halfWidth: number;
  /** Heights known from elsewhere, one per point: the flyovers of the detailed map. */
  knownHeights?: number[];
  /** Only something to pass over, such as a railway: it keeps to the ground. */
  isRailway?: boolean;
}

interface Place extends WorldPoint {
  neighbours: Array<{ place: Place; metres: number }>;
  /** What it must reach, because something passes underneath. */
  neededMetres: number;
  heightMetres: number;
  /** It may not go higher here: something passes over it, or its height is known. */
  mostMetres: number;
  isKnown: boolean;
  isOnBridge: boolean;
  isOnGroundRoad: boolean;
}

interface Crossing {
  upper: Place[];
  lower: Place[];
}

const BUCKET_METRES = 40;
/** Roads that meet share a point of the data to the centimetre. */
const placeKey = ({ x, z }: WorldPoint) => `${Math.round(x * 20)},${Math.round(z * 20)}`;
const metresBetween = (one: WorldPoint, other: WorldPoint) => Math.hypot(other.x - one.x, other.z - one.z);

/** Where two straight pieces cross, as the share along the first; null if they do not. */
function crossingShare(start: WorldPoint, end: WorldPoint, otherStart: WorldPoint, otherEnd: WorldPoint): number | null {
  const [alongX, alongZ, otherX, otherZ] = [end.x - start.x, end.z - start.z, otherEnd.x - otherStart.x, otherEnd.z - otherStart.z];
  const turn = alongX * otherZ - alongZ * otherX;
  if (Math.abs(turn) < 1e-6) return null;
  const share = ((otherStart.x - start.x) * otherZ - (otherStart.z - start.z) * otherX) / turn;
  const otherShare = ((otherStart.x - start.x) * alongZ - (otherStart.z - start.z) * alongX) / turn;
  return share >= 0 && share <= 1 && otherShare >= 0 && otherShare <= 1 ? share : null;
}

/** Spreads heights along the roads, highest (or lowest) first, changing by `slopePerMetre` on the way. */
function spread(from: Place[], valueOf: (place: Place) => number, reach: (place: Place, metres: number) => boolean, slopePerMetre: number): void {
  // Buckets by height instead of a sorted queue: a centimetre more or less makes no difference.
  const queue = new Map<number, Place[]>();
  const add = (place: Place) => {
    const step = Math.round(valueOf(place) * 100);
    queue.set(step, [...(queue.get(step) ?? []), place]);
  };
  from.forEach(add);
  const isGoingDown = slopePerMetre > 0;
  while (queue.size > 0) {
    const step = isGoingDown ? Math.max(...queue.keys()) : Math.min(...queue.keys());
    const places = queue.get(step)!;
    queue.delete(step);
    for (const place of places) {
      if (Math.round(valueOf(place) * 100) !== step) continue;
      for (const { place: next, metres } of place.neighbours) if (reach(next, valueOf(place) - metres * slopePerMetre)) add(next);
    }
  }
}

/** The height above the dry land at every point of every line, in the same order. The lines should have a point every few metres. */
export function workOutHeights(lines: LineWithHeights[], dryLandAt: (spot: WorldPoint) => number, isInWater: (spot: WorldPoint) => boolean): Map<number, number[]> {
  const places = new Map<string, Place>();
  const placesOf = new Map<number, Place[]>();
  for (const { id, line, level, knownHeights, isRailway } of lines) {
    const onLine = line.map((point, index) => {
      // A road and a railway never join, even where a level crossing gives them a point in common.
      const key = isRailway ? `rail ${placeKey(point)}` : placeKey(point);
      let place = places.get(key);
      if (!place) places.set(key, (place = { ...point, neighbours: [], neededMetres: 0, heightMetres: 0, mostMetres: Infinity, isKnown: false, isOnBridge: false, isOnGroundRoad: false }));
      if (knownHeights) Object.assign(place, { isKnown: true, heightMetres: knownHeights[index], neededMetres: knownHeights[index], mostMetres: knownHeights[index] });
      if (level > 0) place.isOnBridge = true;
      else place.isOnGroundRoad = true;
      return place;
    });
    placesOf.set(id, onLine);
    onLine.forEach((place, index) => {
      const next = onLine[index + 1];
      if (!next || next === place) return;
      const metres = metresBetween(place, next);
      place.neighbours.push({ place: next, metres });
      next.neighbours.push({ place, metres });
    });
  }

  // ---- What passes over what ----

  const piecesByBucket = new Map<string, Array<{ line: LineWithHeights; index: number }>>();
  for (const line of lines) {
    line.line.slice(0, -1).forEach((start, index) => {
      const end = line.line[index + 1];
      for (let column = Math.floor(Math.min(start.x, end.x) / BUCKET_METRES); column <= Math.floor(Math.max(start.x, end.x) / BUCKET_METRES); column++) {
        for (let row = Math.floor(Math.min(start.z, end.z) / BUCKET_METRES); row <= Math.floor(Math.max(start.z, end.z) / BUCKET_METRES); row++) {
          const key = `${column},${row}`;
          if (!piecesByBucket.has(key)) piecesByBucket.set(key, []);
          piecesByBucket.get(key)!.push({ line, index });
        }
      }
    });
  }
  /** The places of a line within reach of one of its pieces, along the line. */
  const placesAround = ({ id }: LineWithHeights, index: number, spot: WorldPoint, reachMetres: number) => {
    const onLine = placesOf.get(id)!;
    const around = [onLine[index], onLine[index + 1]];
    for (let before = index - 1; before >= 0 && metresBetween(onLine[before], spot) < reachMetres; before--) around.push(onLine[before]);
    for (let after = index + 2; after < onLine.length && metresBetween(onLine[after], spot) < reachMetres; after++) around.push(onLine[after]);
    return around;
  };
  const crossings: Crossing[] = [];
  const seen = new Set<string>();
  for (const pieces of piecesByBucket.values()) {
    for (const upper of pieces) {
      if (upper.line.level <= 0) continue;
      for (const lower of pieces) {
        if (lower.line.level >= upper.line.level || lower.line.id === upper.line.id) continue;
        const key = `${upper.line.id}:${upper.index}:${lower.line.id}:${lower.index}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const [start, end] = [upper.line.line[upper.index], upper.line.line[upper.index + 1]];
        const [lowerStart, lowerEnd] = [lower.line.line[lower.index], lower.line.line[lower.index + 1]];
        const share = crossingShare(start, end, lowerStart, lowerEnd);
        if (share === null) continue;
        // Where the bridge begins it meets the road it carries on from; that is no crossing.
        const ends = [start, end].map(placeKey);
        if (!lower.line.isRailway && [lowerStart, lowerEnd].map(placeKey).some((place) => ends.includes(place))) continue;
        const spot = { x: start.x + (end.x - start.x) * share, z: start.z + (end.z - start.z) * share };
        crossings.push({ upper: placesAround(upper.line, upper.index, spot, lower.line.halfWidth + 1), lower: placesAround(lower.line, lower.index, spot, upper.line.halfWidth + 1) });
      }
    }
  }

  // ---- Heights ----

  const all = [...places.values()];
  // Only a bridge that passes over something goes up, and with it every bridge it runs on into.
  const highBridges = new Set<Place>(crossings.flatMap(({ upper }) => upper));
  const toVisit = [...highBridges];
  while (toVisit.length > 0) {
    for (const { place } of toVisit.pop()!.neighbours) {
      if (!place.isOnBridge || highBridges.has(place)) continue;
      highBridges.add(place);
      // Past the end of the bridge the road is on the ground again, whatever bridge comes next.
      if (!place.isOnGroundRoad) toVisit.push(place);
    }
  }

  // A layer of 3 only says that it is above the others: it goes higher than one level just where it crosses them.
  // Along a high bridge the road stays up, but for its two ends, where it comes down to the road on the ground.
  const metresFromEnd = new Map<Place, number>();
  for (const place of highBridges) metresFromEnd.set(place, place.isOnGroundRoad && !place.isKnown ? 0 : Infinity);
  spread(
    [...highBridges].filter((place) => metresFromEnd.get(place) === 0),
    (place) => metresFromEnd.get(place)!,
    (place, metres) => highBridges.has(place) && metres < metresFromEnd.get(place)! && Boolean(metresFromEnd.set(place, metres)),
    -1,
  );
  for (const [place, metres] of metresFromEnd) place.neededMetres = Math.max(place.neededMetres, Math.min(levelMetres, metres * slope));

  // A bridge over water runs straight from the bank before it to the one after it, however the land dips in between.
  for (const { id, level } of lines) {
    if (level <= 0) continue;
    const onLine = placesOf.get(id)!;
    const wet = onLine.flatMap((place, index) => (isInWater(place) ? [index] : []));
    if (wet.length === 0) continue;
    const overIt = onLine.slice(Math.max(0, wet[0] - 1), wet.at(-1)! + 2);
    const [oneBankMetres, otherBankMetres] = [overIt[0], overIt.at(-1)!].map(dryLandAt);
    const lengthMetres = metresBetween(overIt[0], overIt.at(-1)!) || 1;
    for (const place of overIt) {
      const deckMetres = oneBankMetres + ((otherBankMetres - oneBankMetres) * Math.min(1, metresBetween(overIt[0], place) / lengthMetres)) + overWater.aboveBanksMetres;
      if (!place.isKnown) place.neededMetres = Math.max(place.neededMetres, deckMetres - dryLandAt(place));
    }
  }

  for (const { lower } of crossings) for (const place of lower) if (!place.isOnBridge) place.mostMetres = Math.min(place.mostMetres, 0);

  const MOST_ROUNDS = 4;
  for (let round = 0; round < MOST_ROUNDS; round++) {
    for (const place of all) place.heightMetres = place.isKnown ? place.heightMetres : place.neededMetres;
    spread(
      all.filter((place) => place.heightMetres > 0),
      (place) => place.heightMetres,
      (place, metres) => !place.isKnown && metres > place.heightMetres && (place.heightMetres = metres) > 0,
      slope,
    );
    for (const place of all) place.heightMetres = Math.min(place.heightMetres, place.mostMetres);
    spread(
      all.filter((place) => Number.isFinite(place.mostMetres)),
      (place) => place.heightMetres,
      (place, metres) => !place.isKnown && metres < place.heightMetres && metres >= 0 && ((place.heightMetres = metres), true),
      -steepestSlope,
    );
    let isSettled = true;
    for (const { upper, lower } of crossings) {
      const neededMetres = Math.max(...lower.map((place) => place.heightMetres)) + levelMetres;
      for (const place of upper) {
        if (place.isKnown || place.neededMetres >= neededMetres - 0.01) continue;
        place.neededMetres = neededMetres;
        isSettled = false;
      }
    }
    if (isSettled) break;
  }

  // ---- Where roads part ----

  // Two roads that part or join lie half over each other for a while. Until they are clear of each other they have to be
  // as high as each other, or one runs under the deck of the other.
  const besideEachOther: Array<[Place, Place]> = [];
  const branchesAt = new Map<Place, Array<{ away: Place[]; halfWidth: number }>>();
  for (const { id, halfWidth, isRailway } of lines) {
    if (isRailway) continue;
    const onLine = placesOf.get(id)!;
    onLine.forEach((place, index) => {
      for (const away of [onLine.slice(index + 1), onLine.slice(0, index).reverse()]) {
        if (away.length > 0) branchesAt.set(place, [...(branchesAt.get(place) ?? []), { away, halfWidth }]);
      }
    });
  }
  for (const branches of branchesAt.values()) {
    if (branches.length < 3) continue;
    branches.forEach((one, index) => {
      for (const other of branches.slice(index + 1)) {
        for (const place of one.away) {
          const nearest = other.away.reduce((best, candidate) => (metresBetween(place, candidate) < metresBetween(place, best) ? candidate : best));
          if (nearest === place || metresBetween(place, nearest) > one.halfWidth + other.halfWidth) break;
          besideEachOther.push([place, nearest]);
        }
      }
    });
  }

  // Rounds off the creases at the foot and the top of every ramp.
  for (let time = 0; time < smoothedTimes; time++) {
    const smoothed = all.map((place) => {
      if (place.isKnown || place.neighbours.length < 2) return place.heightMetres;
      const mean = place.neighbours.reduce((sum, { place: next }) => sum + next.heightMetres, 0) / place.neighbours.length;
      return Math.min((place.heightMetres + mean) / 2, place.mostMetres);
    });
    all.forEach((place, index) => (place.heightMetres = smoothed[index]));
    for (const [one, other] of besideEachOther) {
      if (one.heightMetres === 0 && other.heightMetres === 0) continue;
      const sameMetres = one.isKnown ? one.heightMetres : other.isKnown ? other.heightMetres : (one.heightMetres + other.heightMetres) / 2;
      for (const place of [one, other]) if (!place.isKnown) place.heightMetres = Math.min(sameMetres, place.mostMetres);
    }
  }

  const LOW_BY_METRES = 1.5;
  const tooLow = crossings.filter(({ upper, lower }) => Math.min(...upper.map((place) => place.heightMetres)) - Math.max(...lower.map((place) => place.heightMetres)) < levelMetres - LOW_BY_METRES);
  console.log(`Flyovers: ${crossings.length} crossings, ${tooLow.length} of them lower than they should be`);
  return new Map([...placesOf].map(([id, onLine]) => [id, onLine.map((place) => place.heightMetres)]));
}
