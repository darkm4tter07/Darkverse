// What a station of the railway is made of: its platforms as they lie beside the tracks, their roofs and furniture, a bridge
// over the tracks with stairs down to each platform, and its hall. The pieces are described in data/famous/railway-station.json,
// the numbers are in data/config/landmarks.json → railwayStations, and where everything stands is in the outer city's files.

import * as THREE from 'three';
import { landmarks } from '../config/worldConfig';
import type { FamousThing } from '../schema/famousPlaceSchema';
import type { OuterTile } from '../schema/outerSchemas';
import type { FamousPart } from './famousBuilder';
import { compassHeading } from './flyoverShape';
import { boxAround, nearestPointOnSegment, pointsFromFlat } from './geometry';
import { acrossOf, frameAt, type StationSign } from './metroStationShape';
import { cornerOfTile, toMetres } from './outerPlaces';
import type { WorldPoint } from './projection';
import { groupsOf } from './roadDetails';
import { SeededRandom } from './seededRandom';
import { directionOfHeading } from './viewAngles';

const rules = landmarks.railwayStations;
const platformUpMetres = landmarks.tracks.platforms.heightMetres;
type GroupThing = Extract<FamousThing, { make: 'group' }>;
type HeightAt = (x: number, z: number) => number;

/** The middle of a platform at one spot along it. */
interface PlatformSlice extends WorldPoint {
  widthMetres: number;
}

/** x, z: the middle of all of it. */
export interface RailwayStation extends WorldPoint {
  /** Nothing else in the city goes by it. */
  key: string;
  name: string;
  /** From its middle to the furthest end of a platform. */
  reachMetres: number;
  hall: (WorldPoint & { kind: string; headingDegrees: number }) | null;
  platforms: PlatformSlice[][];
  bridges: WorldPoint[][];
}

const placedHallOf = (name: string) => rules.placed.find((placed) => placed.name === name);

export function coloursOfRailwayStation(name: string): Record<string, string> {
  const wanted = placedHallOf(name)?.look;
  return (rules.looks.find((look) => look.name === wanted) ?? new SeededRandom(`railway look ${name}`).pick(rules.looks)).colours;
}

export function railwayStationsInTile(tile: OuterTile): RailwayStation[] {
  const corner = cornerOfTile(tile.key);
  const spotOf = (x: number, z: number): WorldPoint => ({ x: corner.x + toMetres(x), z: corner.z + toMetres(z) });
  return tile.railwayStations.map(({ name, hall, platforms: packed, bridges }) => {
    const platforms = packed.map((platform) => [...groupsOf(platform, 3)].map(([x, z, width]) => ({ ...spotOf(x, z), widthMetres: toMetres(width) })));
    const { minX, maxX, minZ, maxZ } = boxAround(platforms.flat());
    const middle = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
    return {
      ...middle,
      key: `railway-station ${name} ${middle.x.toFixed(0)},${middle.z.toFixed(0)}`,
      name,
      reachMetres: Math.max(...platforms.flat().map(({ x, z }) => Math.hypot(x - middle.x, z - middle.z))),
      hall: hall && { kind: hall.kind, ...spotOf(hall.at[0], hall.at[1]), headingDegrees: hall.at[2] },
      platforms,
      bridges: bridges.map((bridge) => pointsFromFlat(bridge).map(({ x, z }) => spotOf(x, z))),
    };
  });
}

/** One platform from end to end. */
export class PlatformLine {
  readonly lengthMetres: number;
  private readonly alongs: number[] = [];
  private readonly levels: number[];

  constructor(
    readonly slices: PlatformSlice[],
    heightAt: HeightAt,
  ) {
    let metres = 0;
    slices.forEach((slice, index) => {
      if (index > 0) metres += Math.hypot(slice.x - slices[index - 1].x, slice.z - slices[index - 1].z);
      this.alongs.push(metres);
    });
    this.lengthMetres = metres;
    this.levels = slices.map(({ x, z }) => heightAt(x, z) + platformUpMetres);
  }

  /** `levelMetres`: of its top. Beyond its ends it goes on straight and level. */
  at(alongMetres: number): PlatformSlice & { along: WorldPoint; levelMetres: number; rises: number } {
    const { slices, alongs, levels } = this;
    let end = alongs.findIndex((metres) => metres >= alongMetres);
    end = end === -1 ? alongs.length - 1 : Math.max(1, end);
    const [start, metres] = [end - 1, alongs[end] - alongs[end - 1]];
    const share = (alongMetres - alongs[start]) / metres;
    const onIt = Math.min(1, Math.max(0, share));
    const between = (from: number, to: number, how: number) => from + (to - from) * how;
    const [from, to] = [slices[start], slices[end]];
    return {
      x: between(from.x, to.x, share),
      z: between(from.z, to.z, share),
      widthMetres: between(from.widthMetres, to.widthMetres, onIt),
      along: { x: (to.x - from.x) / metres, z: (to.z - from.z) / metres },
      levelMetres: between(levels[start], levels[end], onIt),
      rises: share === onIt ? (levels[end] - levels[start]) / metres : 0,
    };
  }

  /** Of its top at one of its slices. */
  levelMetresAt(slice: number): number {
    return this.levels[slice];
  }

  covers(spot: WorldPoint): boolean {
    const place = this.at(this.nearestTo(spot));
    return Math.hypot(place.x - spot.x, place.z - spot.z) < place.widthMetres / 2;
  }

  /** How far along it is nearest to a spot. */
  nearestTo({ x, z }: WorldPoint): number {
    let [nearestMetres, best] = [0, Infinity];
    this.slices.slice(1).forEach((end, index) => {
      const start = this.slices[index];
      const spot = nearestPointOnSegment(x, z, start, end);
      const metres = Math.hypot(spot.x - x, spot.z - z);
      if (metres < best) [nearestMetres, best] = [this.alongs[index] + Math.hypot(spot.x - start.x, spot.z - start.z), metres];
    });
    return nearestMetres;
  }
}

/** Where somebody waits for a train. */
export interface WaitingSpot {
  at: THREE.Vector3;
  headingDegrees: number;
  sits: boolean;
  /** Up and down between `at` and here, straight on in the way they face. */
  walksTo: THREE.Vector3 | null;
  /** They are there while more than this share of all of them is. */
  isThereBelowShare: number;
}

export interface DescribedRailwayStation {
  parts: FamousPart[];
  colours: Record<string, string>;
  signs: StationSign[];
  waiting: WaitingSpot[];
}

/** Is it another platform or the tracks? Not a game decision. */
const BESIDE_EDGE_METRES = 0.4;

/** The described pieces of a platform are laid along it one after the other, as wide as it is there. */
function describePlatform(platform: PlatformLine, name: string, stairs: Array<{ from: number; to: number }>, others: PlatformLine[], random: SeededRandom): { part: FamousPart; signs: StationSign[]; waiting: WaitingSpot[] } {
  const { pieceMetres, describedWidthMetres } = rules.platforms;
  const count = Math.max(1, Math.round(platform.lengthMetres / pieceMetres));
  const lengthMetres = platform.lengthMetres / count;
  const things: FamousThing[] = [];
  const waiting: WaitingSpot[] = [];
  const spotAt = (along: number, across: number) => {
    const { x, z, along: way, levelMetres } = platform.at(along);
    return new THREE.Vector3(x - way.z * across, levelMetres, z + way.x * across);
  };
  const { people } = rules;
  const add = (group: string, along: number, more: Partial<GroupThing> = {}, across = 0) => things.push({ make: 'group', group, at: [along, 0, across], ...more });
  for (let piece = 0; piece < count; piece++) {
    const along = (piece + 0.5) * lengthMetres;
    const widthShare = platform.at(along).widthMetres / describedWidthMetres;
    const stretch: [number, number, number] = [lengthMetres / pieceMetres, 1, widthShare];
    add('platform-floor', along, { stretch });
    // Where two platforms lie side by side they are one, without lines between them.
    for (const side of [1, -1]) {
      const justBeside = spotAt(along, side * (platform.at(along).widthMetres / 2 + BESIDE_EDGE_METRES));
      if (!others.some((other) => other.covers(justBeside))) add('platform-edge', along, side === 1 ? { stretch } : { stretch, turnDegrees: 180 });
    }
    const isUnderStairs = stairs.some(({ from, to }) => along + lengthMetres / 2 > from && along - lengthMetres / 2 < to);
    if (isUnderStairs) continue;
    const isRoofed = Math.abs(along / platform.lengthMetres - 0.5) < rules.roofedShare / 2;
    if (isRoofed) add('platform-roof', along, { stretch });
    else add('platform-lamp', along);
    for (const { group, everyPieces, startsAtPiece, acrossShare, headingAcross } of rules.onPlatforms) {
      if (piece % everyPieces === startsAtPiece) add(group, along, headingAcross ? { turnDegrees: 90 } : {}, acrossShare * (describedWidthMetres / 2) * widthShare);
    }
    const halfWidth = platform.at(along).widthMetres / 2;
    const heading = compassHeading(platform.at(along).along);
    for (let number = 0; number < people.toAPiece; number++) {
      // On both sides, clear of posts and benches in the middle and of the edge.
      const across = random.pick([1, -1]) * halfWidth * random.between(people.acrossShare.min, people.acrossShare.max);
      const spot = { sits: false, walksTo: null, isThereBelowShare: random.next() };
      if (random.next() < people.walkShare) {
        const way = random.pick([1, -1]);
        const metres = Math.min(people.walkMetres, way > 0 ? platform.lengthMetres - along : along);
        waiting.push({ ...spot, at: spotAt(along, across), walksTo: spotAt(along + way * metres, across), headingDegrees: heading + (way > 0 ? 0 : 180) });
      } else waiting.push({ ...spot, at: spotAt(along + random.between(-0.4, 0.4) * lengthMetres, across), headingDegrees: heading + (across > 0 ? 90 : -90) + random.between(-50, 50) });
    }
    for (const { group, everyPieces, startsAtPiece, acrossShare } of rules.onPlatforms) {
      if (group !== people.bench.group || piece % everyPieces !== startsAtPiece) continue;
      for (const alongBench of people.bench.seatsAlong) if (random.next() < people.bench.takenShare) waiting.push({ at: spotAt(along + alongBench, acrossShare * halfWidth + people.bench.seatAcross), headingDegrees: heading + 90, sits: true, walksTo: null, isThereBelowShare: random.next() });
    }
  }
  const ramp = { stretch: [1, 1, platform.at(0).widthMetres / describedWidthMetres] as [number, number, number] };
  add('platform-ramp', -rules.platforms.sliceMetres / 2, ramp);
  add('platform-ramp', platform.lengthMetres + rules.platforms.sliceMetres / 2, { ...ramp, turnDegrees: 180 });

  const { fromEndsMetres, upMetres, outMetres, ...board } = rules.nameBoards;
  const signs = [fromEndsMetres, platform.lengthMetres - fromEndsMetres].flatMap((along) => {
    add('name-board', along);
    const place = platform.at(along);
    return [1, -1].map((side): StationSign => ({
      ...board,
      lines: [name],
      x: place.x + place.along.x * side * outMetres,
      z: place.z + place.along.z * side * outMetres,
      headingDegrees: (compassHeading({ x: place.along.x * side, z: place.along.z * side }) + 360) % 360,
      bottomMetres: place.levelMetres + upMetres,
    }));
  });
  const bend = (place: THREE.Matrix4) => {
    const along = place.elements[12];
    const middle = platform.at(along);
    return frameAt(middle, middle.levelMetres, middle.along, middle.rises).multiply(new THREE.Matrix4().makeTranslation(-along, 0, 0)).multiply(place);
  };
  return { part: { things, from: new THREE.Matrix4(), bend }, signs, waiting };
}

/** A bridge, and where on which platform its stairs come down. */
function describeBridge(spots: WorldPoint[], platforms: PlatformLine[]): { parts: FamousPart[]; stairs: Array<{ platform: PlatformLine; from: number; to: number }> } {
  const { upMetres, pieceMetres, halfWidthMetres, stairsMetres } = rules.bridges;
  const [first, last] = [spots[0], spots.at(-1)!];
  const betweenMetres = Math.hypot(last.x - first.x, last.z - first.z);
  const along = { x: (last.x - first.x) / betweenMetres, z: (last.z - first.z) / betweenMetres };
  const across = acrossOf(along);
  const landings = spots.map((spot) => {
    const onPlatform = platforms.map((platform) => ({ platform, at: platform.nearestTo(spot) })).reduce((best, other) => {
      const metresTo = ({ platform, at }: typeof best) => Math.hypot(platform.at(at).x - spot.x, platform.at(at).z - spot.z);
      return metresTo(other) < metresTo(best) ? other : best;
    });
    const { platform, at } = onPlatform;
    // Down the way there is more of the platform left.
    const way = at < platform.lengthMetres / 2 ? 1 : -1;
    const foot = platform.at(at + way * stairsMetres);
    const direction = { x: platform.at(at).along.x * way, z: platform.at(at).along.z * way };
    return { spot, platform, at, way, direction, footMetres: foot.levelMetres, topMetres: platform.at(at).levelMetres, alongMetres: (spot.x - first.x) * along.x + (spot.z - first.z) * along.z, side: direction.x * across.x + direction.z * across.z > 0 ? 1 : -1 };
  });
  const deckMetres = Math.max(...landings.map(({ topMetres }) => topMetres)) + upMetres;

  const things: FamousThing[] = [];
  const add = (group: string, at: GroupThing['at'], more: Partial<GroupThing> = {}) => things.push({ make: 'group', group, at, ...more });
  const [startMetres, endMetres] = [-halfWidthMetres, betweenMetres + halfWidthMetres];
  const count = Math.max(1, Math.round((endMetres - startMetres) / pieceMetres));
  const lengthMetres = (endMetres - startMetres) / count;
  for (let piece = 0; piece < count; piece++) add('bridge-deck', [startMetres + (piece + 0.5) * lengthMetres, 0, 0], { stretch: [lengthMetres / pieceMetres, 1, 1] });
  for (const end of [startMetres, endMetres]) add('bridge-end', [end, 0, 0]);
  for (const side of [1, -1]) {
    let from = startMetres;
    // Open where stairs begin.
    const openings = landings.filter((landing) => landing.side === side).map(({ alongMetres }) => alongMetres).sort((one, other) => one - other);
    for (const opening of [...openings, null]) {
      const to = opening === null ? endMetres : opening - rules.bridges.stairsHalfWidthMetres;
      if (to - from > 0.05) add('bridge-side', [(from + to) / 2, 0, side * halfWidthMetres], { stretch: [to - from, 1, 1] });
      if (opening !== null) from = opening + rules.bridges.stairsHalfWidthMetres;
    }
  }
  for (const { alongMetres, topMetres } of landings) add('bridge-legs', [alongMetres, 0, 0], { stretch: [1, (deckMetres - topMetres) / upMetres, 1] });
  const parts: FamousPart[] = [{ things, from: frameAt(first, deckMetres, along) }];
  for (const { spot, direction, footMetres } of landings) parts.push({ things: [{ make: 'group', group: 'bridge-stairs', stretch: [1, (deckMetres - footMetres) / upMetres, 1] }], from: frameAt(spot, deckMetres, direction) });
  return { parts, stairs: landings.map(({ platform, at, way }) => ({ platform, from: Math.min(at - way * halfWidthMetres, at + way * stairsMetres), to: Math.max(at - way * halfWidthMetres, at + way * stairsMetres) })) };
}

export function describeRailwayStation({ name, hall, platforms, bridges }: RailwayStation, heightAt: HeightAt): DescribedRailwayStation {
  const lines = platforms.map((slices) => new PlatformLine(slices, heightAt));
  const built = bridges.map((spots) => describeBridge(spots, lines));
  const stairs = built.flatMap((bridge) => bridge.stairs);
  const parts = built.flatMap((bridge) => bridge.parts);
  const signs: StationSign[] = [];
  const waiting: WaitingSpot[] = [];
  const random = new SeededRandom(`railway station ${name}`);
  for (const line of lines) {
    const described = describePlatform(line, name, stairs.filter(({ platform }) => platform === line), lines.filter((other) => other !== line), random);
    parts.push(described.part);
    signs.push(...described.signs);
    waiting.push(...described.waiting);
  }
  if (hall) {
    const { nameAt: [along, up, out], nameMetres: [widthMetres, heightMetres], nameColours: [boardColour, letteringColour] } = rules.halls[hall.kind];
    const direction = directionOfHeading(hall.headingDegrees);
    const front = acrossOf(direction);
    const groundMetres = heightAt(hall.x, hall.z);
    parts.push({ things: [{ make: 'group', group: hall.kind }], from: frameAt(hall, groundMetres, direction) });
    signs.push({ lines: [name], widthMetres, heightMetres, boardColour, letteringColour, x: hall.x + direction.x * along + front.x * out, z: hall.z + direction.z * along + front.z * out, headingDegrees: (hall.headingDegrees + 90) % 360, bottomMetres: groundMetres + up });
  }
  return { parts, colours: coloursOfRailwayStation(name), signs, waiting };
}
