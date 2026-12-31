// The stations of the railway on the ground: which platforms belong to which, where the hall stands and where a bridge goes
// over the tracks. Platforms come from OpenStreetMap; a station without any gets one on each side of its tracks. The halls
// of the big ones stand where their real outlines are (data/config/landmarks.json → railwayStations → placed); any other
// hall goes beside its outermost platform, where there is room.

import { landmarks } from '../src/config/worldConfig';
import { compassHeading } from '../src/world/flyoverShape';
import { centreOf, distanceToSegment, overlapArea, polygonArea, rectangle } from '../src/world/geometry';
import { LineThrough } from '../src/world/lineThrough';
import { toWorld, type WorldPoint } from '../src/world/projection';
import { directionOfHeading } from '../src/world/viewAngles';
import type { OuterPlace } from './download-outer-places';
import { railwayPlatforms, type Placed, type Track } from './outerLandmarks';
import { RoadSegments } from './roadSegments';

const rules = landmarks.railwayStations;

/** The middle of a platform at one spot along it, and how wide it is there. */
export interface PlatformSlice extends WorldPoint {
  widthMetres: number;
}
export type Platform = PlatformSlice[];

export interface RailwayStation extends WorldPoint {
  name: string;
  hall: (Placed & { kind: string }) | null;
  platforms: Platform[];
  /** Each goes from the first of its spots, all in the middle of platforms, to the last. */
  bridges: WorldPoint[][];
}

const metresBetween = (one: WorldPoint, other: WorldPoint) => Math.hypot(one.x - other.x, one.z - other.z);
const acrossOf = ({ x, z }: WorldPoint): WorldPoint => ({ x: -z, z: x });
const from = (spot: WorldPoint, along: WorldPoint, metres: number): WorldPoint => ({ x: spot.x + along.x * metres, z: spot.z + along.z * metres });
const headingOf = (direction: WorldPoint) => Math.round(compassHeading(direction) + 360) % 360;
const dot = (one: WorldPoint, other: WorldPoint) => one.x * other.x + one.z * other.z;
const directionBetween = (start: WorldPoint, end: WorldPoint): WorldPoint => {
  const metres = metresBetween(start, end) || 1;
  return { x: (end.x - start.x) / metres, z: (end.z - start.z) / metres };
};

/** The ground a platform covers, piece by piece. */
export const groundOfPlatform = (platform: Platform): WorldPoint[][] =>
  platform.slice(1).map((end, index) => {
    const start = platform[index];
    return rectangle({ x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 }, headingOf(directionBetween(start, end)), metresBetween(start, end), (start.widthMetres + end.widthMetres) / 2);
  });

export const groundOfHall = ({ kind, headingDegrees, ...spot }: NonNullable<RailwayStation['hall']>): WorldPoint[] => {
  const { lengthMetres, depthMetres } = rules.halls[kind];
  // Up to the platform behind it, or a tree could grow in between.
  const behindMetres = rules.hallFromPlatformMetres;
  return rectangle(from(spot, acrossOf(directionOfHeading(headingDegrees)), (rules.forecourtMetres - behindMetres) / 2), headingDegrees, lengthMetres, depthMetres + rules.forecourtMetres + behindMetres);
};

/** The open square before one of the big halls: houses the data has stay, but none is made up there. */
export function squareOfHall({ kind, headingDegrees, ...spot }: NonNullable<RailwayStation['hall']>): WorldPoint[] {
  const { lengthMetres, depthMetres } = rules.halls[kind];
  return rectangle(from(spot, acrossOf(directionOfHeading(headingDegrees)), (depthMetres + rules.squareMetres) / 2), headingDegrees, lengthMetres, rules.squareMetres);
}

/** An outline cut across every few metres, from one end of it to the other. */
function slicesOf(outline: WorldPoint[]): Platform {
  const [start, end] = outline.flatMap((one) => outline.map((other) => [one, other])).reduce((longest, pair) => (metresBetween(pair[0], pair[1]) > metresBetween(longest[0], longest[1]) ? pair : longest));
  const along = directionBetween(start, end);
  const across = acrossOf(along);
  const lengthMetres = metresBetween(start, end);
  const { sliceMetres, widthMetres } = rules.platforms;
  const count = Math.max(1, Math.round(lengthMetres / sliceMetres));
  const slices: Platform = [];
  for (let slice = 0; slice <= count; slice++) {
    // Its ends may be cut off at a slant: a little way in both sides are there.
    const alongMetres = Math.min(lengthMetres - 0.5, Math.max(0.5, (slice * lengthMetres) / count));
    const sides = outline.flatMap((corner, index): number[] => {
      const next = outline[(index + 1) % outline.length];
      const [here, there] = [corner, next].map((spot) => dot({ x: spot.x - start.x, z: spot.z - start.z }, along) - alongMetres);
      if (here < 0 === there < 0) return [];
      const share = here / (here - there);
      return [dot({ x: corner.x + (next.x - corner.x) * share - start.x, z: corner.z + (next.z - corner.z) * share - start.z }, across)];
    });
    if (sides.length < 2) continue;
    const [left, right] = [Math.min(...sides), Math.max(...sides)];
    const width = Math.min(widthMetres.max, right - left);
    if (width < widthMetres.min) continue;
    slices.push({ ...from(from(start, along, alongMetres), across, (left + right) / 2), widthMetres: width });
  }
  return slices;
}

/** The longest stretch of it that is free. */
function freeStretch(platform: Platform, isFree: (ground: WorldPoint[]) => boolean): Platform {
  let [longest, going]: [Platform, Platform] = [[], []];
  groundOfPlatform(platform).forEach((ground, index) => {
    going = isFree(ground) ? [...(going.length > 0 ? going : [platform[index]]), platform[index + 1]] : [];
    if (going.length > longest.length) longest = going;
  });
  return longest;
}

const lengthOf = (platform: Platform) => (platform.length > 1 ? metresBetween(platform[0], platform.at(-1)!) : 0);

export function railwayStationsOf(places: OuterPlace[], tracks: Track[], isOuter: (spot: WorldPoint) => boolean, isFreeOfRoads: (outline: WorldPoint[]) => boolean, isFreeOfFlyovers: (outline: WorldPoint[]) => boolean, isRoadWithin: (spot: WorldPoint, metres: number) => boolean): { stations: RailwayStation[]; leftOver: WorldPoint[][] } {
  const outlines = railwayPlatforms(places).filter((outline) => outline.every(isOuter));
  const lines = tracks.map(({ line }) => line);
  const trackPieces = new RoadSegments();
  // As far as anybody below looks for one.
  for (const { id, line } of tracks) trackPieces.addRoad(id, line, rules.halls[rules.commonHall].depthMetres);
  const isClearOfTracks = (ground: WorldPoint[], metres: number) => {
    const middle = centreOf(ground);
    return !trackPieces.near(middle).some(({ start, end }) => distanceToSegment(middle.x, middle.z, start, end) < metres);
  };

  const stations: RailwayStation[] = [];
  for (const { tags, line } of places) {
    const name = rules.wordsLeftOut.reduce((left, words) => left.replace(words, ''), tags['name:en'] ?? tags.name ?? '').trim();
    if (!['station', 'halt'].includes(tags.railway) || tags.station === 'subway' || tags.subway || line.length > 1 || name === '' || rules.leftOut.includes(name)) continue;
    const spot = centreOf(line.map(([lat, lon]) => toWorld(lat, lon)));
    if (isOuter(spot) && !stations.some((station) => metresBetween(station, spot) < rules.apartMetres)) stations.push({ ...spot, name, hall: null, platforms: [], bridges: [] });
  }
  // Longer than any grid of near things: a station looks at the tracks around it only.
  const linesNear = (spot: WorldPoint, metres: number) => lines.filter((line) => line.some((point) => metresBetween(point, spot) < metres));

  const leftOver: WorldPoint[][] = [];
  for (const outline of outlines) {
    const middle = centreOf(outline);
    const nearest = stations.reduce<RailwayStation | null>((best, station) => (metresBetween(station, middle) < (best ? metresBetween(best, middle) : rules.platforms.withinMetres) ? station : best), null);
    const platform = slicesOf(outline);
    if (nearest && lengthOf(platform) > rules.platforms.shortestMetres && polygonArea(outline) > 0) nearest.platforms.push(platform);
    else leftOver.push(outline);
  }

  for (const station of stations) {
    if (station.platforms.length === 0) station.platforms = madeUpPlatforms(station, linesNear(station, rules.madeUp.lengthMetres), isClearOfTracks, isFreeOfRoads);
    if (station.platforms.length === 0) continue;
    station.hall = hallOf(station, isClearOfTracks, isFreeOfRoads, isRoadWithin);
    station.bridges = bridgesOf(station, isFreeOfFlyovers);
  }
  return { stations: stations.filter(({ platforms }) => platforms.length > 0), leftOver };
}

/** One on each side of all the tracks that lie close together there. */
function madeUpPlatforms(station: RailwayStation, lines: WorldPoint[][], isClearOfTracks: (ground: WorldPoint[], metres: number) => boolean, isFreeOfRoads: (outline: WorldPoint[]) => boolean): Platform[] {
  const { lengthMetres, widthMetres, fromTrackMetres, nextTrackWithinMetres, onTrackWithinMetres } = rules.madeUp;
  const pieces = lines.flatMap((line) => line.slice(1).map((end, index) => ({ start: line[index], end, metres: distanceToSegment(station.x, station.z, line[index], end) })));
  const nearest = pieces.reduce<(typeof pieces)[number] | null>((best, piece) => (piece.metres < (best?.metres ?? onTrackWithinMetres) ? piece : best), null);
  if (!nearest) return [];
  const along = directionBetween(nearest.start, nearest.end);
  const across = acrossOf(along);
  const onTrack = from(station, across, dot({ x: nearest.start.x - station.x, z: nearest.start.z - station.z }, across));
  /** Where the line straight across the tracks meets each of them. */
  const crossings = pieces.flatMap(({ start, end }) => {
    const [here, there] = [start, end].map((spot) => dot({ x: spot.x - onTrack.x, z: spot.z - onTrack.z }, along));
    if (here < 0 === there < 0) return [];
    const share = here / (here - there);
    return [dot({ x: start.x + (end.x - start.x) * share - onTrack.x, z: start.z + (end.z - start.z) * share - onTrack.z }, across)];
  });
  const track = new LineThrough(lines, onTrack, headingOf(along), lengthMetres / 2);
  const count = Math.round(lengthMetres / rules.platforms.sliceMetres);
  return [1, -1].flatMap((side) => {
    let outermost = 0;
    for (const metres of crossings.map((crossing) => crossing * side).sort((one, other) => one - other)) if (metres > outermost && metres - outermost < nextTrackWithinMetres) outermost = metres;
    const outMetres = side * (outermost + fromTrackMetres + widthMetres / 2);
    const platform = Array.from({ length: count + 1 }, (_, slice): PlatformSlice => {
      const place = track.at((slice / count - 0.5) * lengthMetres);
      return { ...from(place, acrossOf(place.along), outMetres), widthMetres };
    });
    const free = freeStretch(platform, (ground) => isFreeOfRoads(ground) && isClearOfTracks(ground, widthMetres / 2 + fromTrackMetres * 0.8));
    return lengthOf(free) >= rules.platforms.shortestMetres ? [free] : [];
  });
}

function hallOf(station: RailwayStation, isClearOfTracks: (ground: WorldPoint[], metres: number) => boolean, isFreeOfRoads: (outline: WorldPoint[]) => boolean, isRoadWithin: (spot: WorldPoint, metres: number) => boolean): RailwayStation['hall'] {
  const grounds = station.platforms.flatMap(groundOfPlatform);
  const isClearOfPlatforms = (spot: Placed, kind: string) => {
    const { lengthMetres, depthMetres } = rules.halls[kind];
    // The steps between the two may touch the platform a little where it bends.
    const ground = rectangle(spot, spot.headingDegrees, lengthMetres, depthMetres + rules.hallFromPlatformMetres);
    return grounds.every((platform) => overlapArea(platform, ground) === 0);
  };
  const placed = rules.placed.find(({ name }) => name === station.name);
  if (placed) {
    const spot = toWorld(placed.lat, placed.lon);
    // Its front is on the side the platforms are not on.
    const middle = centreOf(station.platforms.map(centreOf));
    const isRightWay = dot({ x: middle.x - spot.x, z: middle.z - spot.z }, acrossOf(directionOfHeading(placed.headingDegrees))) < 0;
    const headingDegrees = isRightWay ? placed.headingDegrees : (placed.headingDegrees + 180) % 360;
    const outwards = acrossOf(directionOfHeading(headingDegrees));
    // As near to its platform as it goes.
    let outMetres = -rules.placedHallMovesMetres;
    while (outMetres < rules.halls[placed.hall].depthMetres && !isClearOfPlatforms({ ...from(spot, outwards, outMetres), headingDegrees }, placed.hall)) outMetres++;
    return { ...from(spot, outwards, outMetres), headingDegrees, kind: placed.hall };
  }

  const kind = rules.commonHall;
  const { depthMetres } = rules.halls[kind];
  const { alongMetres, stepMetres, roadWithinMetres } = rules.hallSearch;
  const found: Array<{ hall: NonNullable<RailwayStation['hall']>; score: number }> = [];
  for (const platform of station.platforms) {
    const nearest = platform.reduce((best, slice, index) => (metresBetween(slice, station) < metresBetween(platform[best], station) ? index : best), 0);
    const reach = Math.round(alongMetres / rules.platforms.sliceMetres);
    for (let index = Math.max(1, nearest - reach); index <= Math.min(platform.length - 2, nearest + reach); index++) {
      const along = directionBetween(platform[index - 1], platform[index + 1]);
      for (const side of [1, -1]) {
        const outwards = { x: acrossOf(along).x * side, z: acrossOf(along).z * side };
        const spot = from(platform[index], outwards, platform[index].widthMetres / 2 + rules.hallFromPlatformMetres + depthMetres / 2);
        const hall = { ...spot, headingDegrees: headingOf({ x: along.x * side, z: along.z * side }), kind };
        if (!isClearOfPlatforms(hall, kind) || !isFreeOfRoads(groundOfHall(hall)) || !isClearOfTracks([spot], depthMetres)) continue;
        // The nearer to a road and to the middle of the station, the better.
        let roadMetres = stepMetres;
        while (roadMetres < roadWithinMetres && !isRoadWithin(from(spot, outwards, depthMetres / 2 + rules.forecourtMetres), roadMetres)) roadMetres += stepMetres;
        found.push({ hall, score: roadMetres * 2 + metresBetween(spot, station) });
      }
    }
  }
  return found.sort((one, other) => one.score - other.score)[0]?.hall ?? null;
}

/** Straight across from platform to platform, beside the hall. */
function bridgesOf({ hall, platforms, ...middle }: RailwayStation, isFreeOfFlyovers: (outline: WorldPoint[]) => boolean): WorldPoint[][] {
  if (platforms.length < 2) return [];
  const longest = platforms.reduce((best, platform) => (lengthOf(platform) > lengthOf(best) ? platform : best));
  const along = hall ? directionOfHeading(hall.headingDegrees) : directionBetween(longest[0], longest.at(-1)!);
  const across = acrossOf(along);
  const start = hall ?? middle;
  const { fromHallMetres, secondFromPlatforms, clearOfEndsMetres, apartAtMostMetres } = rules.bridges;
  const halfHall = hall ? rules.halls[hall.kind].lengthMetres / 2 : 0;
  const crossingAt = (alongMetres: number): WorldPoint[] => {
    const spots = platforms.flatMap((platform) =>
      platform.slice(1).flatMap((end, index): WorldPoint[] => {
        const begin = platform[index];
        const [here, there] = [begin, end].map((spot) => dot({ x: spot.x - start.x, z: spot.z - start.z }, along) - alongMetres);
        if (here < 0 === there < 0) return [];
        const share = here / (here - there);
        const spot = { x: begin.x + (end.x - begin.x) * share, z: begin.z + (end.z - begin.z) * share };
        const hasRoomForStairs = Math.min(metresBetween(spot, platform[0]), metresBetween(spot, platform.at(-1)!)) > clearOfEndsMetres;
        return hasRoomForStairs ? [spot] : [];
      }),
    );
    // From platform to platform as long as the next is not too far.
    let [most, going]: [WorldPoint[], WorldPoint[]] = [[], []];
    for (const spot of spots.sort((one, other) => dot(one, across) - dot(other, across))) {
      going = going.length > 0 && metresBetween(spot, going.at(-1)!) > apartAtMostMetres ? [spot] : [...going, spot];
      if (going.length > most.length) most = going;
    }
    return most.length < 2 || !isFreeOfFlyovers([most[0], most.at(-1)!]) ? [] : most;
  };
  const bridgeBeside = (side: number): WorldPoint[] => {
    let best: WorldPoint[] = [];
    for (let metres = fromHallMetres.min; metres <= fromHallMetres.max; metres += rules.platforms.sliceMetres) {
      const crossing = crossingAt(side * (halfHall + metres));
      if (crossing.length > best.length) best = crossing;
    }
    return best;
  };
  const bridges = [1, -1].map(bridgeBeside).filter((bridge) => bridge.length > 1).sort((one, other) => other.length - one.length);
  return platforms.length >= secondFromPlatforms ? bridges : bridges.slice(0, 1);
}
