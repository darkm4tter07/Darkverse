// What makes a place outside the detailed map recognisable from afar, out of OpenStreetMap: railway tracks with their
// masts, metro stations, platforms, the towers of the big power lines, temples and other places of worship, water towers
// and chimneys. How they look is in data/config/landmarks.json; what is worked out here is only where they go.

import { landmarks as rules } from '../src/config/worldConfig';
import { compassHeading } from '../src/world/flyoverShape';
import { centreOf, distanceToSegment, isInsidePolygon, nearestPointOnSegment, polygonArea, rectangle, withPointsEvery } from '../src/world/geometry';
import { LineThrough } from '../src/world/lineThrough';
import type { MetroLayout } from '../src/world/metroStationShape';
import { boxAlongLongestWall } from '../src/world/houseBoxes';
import { toWorld, type WorldPoint } from '../src/world/projection';
import type { OuterPlace } from './download-outer-places';
import type { OuterWay } from './download-outer-roads';
import { RoadSegments } from './roadSegments';
import { walkAlong } from './walkAlong';

const isYes = (tag: string | undefined) => tag !== undefined && tag !== 'no';
const headingOf = (direction: WorldPoint) => Math.round(compassHeading(direction) + 360) % 360;
const leftOf = (spot: WorldPoint, direction: WorldPoint, metres: number): WorldPoint => ({ x: spot.x + direction.z * metres, z: spot.z - direction.x * metres });
const further = (spot: WorldPoint, direction: WorldPoint, metres: number): WorldPoint => ({ x: spot.x + direction.x * metres, z: spot.z + direction.z * metres });

export interface Track {
  id: number;
  line: WorldPoint[];
}
export interface Placed extends WorldPoint {
  headingDegrees: number;
}
export type LandmarkKind = 'temple' | 'mosque' | 'gurudwara' | 'church' | 'water-tower' | 'chimney';
export interface Landmark extends Placed {
  kind: LandmarkKind;
  /** The roof it stands on; 0 = the ground. */
  roofFloors: number;
  /** How wide it may be. */
  sizeMetres: number;
}
export interface MetroStation extends Placed {
  name: string;
  /** Of metroStations.lineColours. */
  lineColour: string;
  /** Two tracks between two platforms, one track, or one platform between two tracks. */
  layout: MetroLayout;
}

/** Every railway track that lies on the ground, the metro's in its depots too. A bridge of the railway stays level: the road goes under it. */
export function tracksOnGround(ways: OuterWay[]): Track[] {
  return ways
    .filter(({ tags, geometry }) => geometry.length > 1 && !isYes(tags.tunnel) && (tags.railway === 'rail' || (tags.railway === 'subway' && !isYes(tags.bridge))))
    .map(({ id, geometry }) => ({ id, line: withPointsEvery(geometry.map(({ lat, lon }) => toWorld(lat, lon)), rules.tracks.pointEveryMetres) }));
}

/** The masts that hold the electric wire: on the left of a track, and none where the next track is too close for it. */
export function mastsBeside(tracks: Track[], isFree: (spot: WorldPoint) => boolean): Placed[] {
  const { everyMetres, besideTrackMetres, clearOfTracksMetres } = rules.tracks.masts;
  const allTracks = new RoadSegments();
  for (const { id, line } of tracks) allTracks.addRoad(id, line, clearOfTracksMetres);
  const masts: Placed[] = [];
  for (const { line } of tracks) {
    walkAlong(line, everyMetres / 2, () => everyMetres, (point, direction) => {
      const spot = leftOf(point, direction, besideTrackMetres);
      const isBetweenTracks = allTracks.near(spot).some(({ start, end }) => distanceToSegment(spot.x, spot.z, start, end) < clearOfTracksMetres);
      if (!isBetweenTracks && isFree(spot)) masts.push({ ...spot, headingDegrees: headingOf(direction) });
    });
  }
  return masts;
}

const pointsOf = ({ line }: OuterPlace): WorldPoint[] => {
  const points = line.map(([lat, lon]) => toWorld(lat, lon));
  const isRing = points.length > 3 && points[0].x === points.at(-1)!.x && points[0].z === points.at(-1)!.z;
  return isRing ? points.slice(0, -1) : points;
};

/** A piece of the metro's viaduct: the line down its middle. */
export interface MetroLine {
  line: WorldPoint[];
  isSingleTrack?: boolean;
}

/** The nearest spot on any of the lines, and the way its line runs there. */
function nearestOnLines(lines: MetroLine[], spot: WorldPoint, withinMetres: number): { spot: WorldPoint; direction: WorldPoint; metres: number; on: MetroLine } | null {
  let nearest: ReturnType<typeof nearestOnLines> = null;
  for (const on of lines) {
    for (let index = 0; index + 1 < on.line.length; index++) {
      const [start, end] = [on.line[index], on.line[index + 1]];
      const place = nearestPointOnSegment(spot.x, spot.z, start, end);
      const metres = Math.hypot(place.x - spot.x, place.z - spot.z);
      const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z);
      if (lengthMetres === 0 || metres >= (nearest?.metres ?? withinMetres)) continue;
      nearest = { spot: place, direction: { x: (end.x - start.x) / lengthMetres, z: (end.z - start.z) / lengthMetres }, metres, on };
    }
  }
  return nearest;
}

/** Stations of the metro that stand on its pillars; those under the ground only have their entrances, which the data does not have. */
export function metroStationsOn(places: OuterPlace[], lines: MetroLine[], lineColourAt: (spot: WorldPoint) => string, isOwn: (spot: WorldPoint) => boolean): MetroStation[] {
  const { onViaductWithinMetres, apartMetres, wordsLeftOut, lengthMetres, islandTracksApartMetres } = rules.metroStations;
  const stations: MetroStation[] = [];
  for (const place of places) {
    if (place.tags.railway !== 'station' || place.tags.station !== 'subway' || !place.tags.name) continue;
    const marked = centreOf(pointsOf(place));
    const nearest = nearestOnLines(lines, marked, onViaductWithinMetres);
    if (!nearest) continue;
    // A single piece of the line may be short and point anywhere: what counts is the way it runs through the whole station.
    const direction = new LineThrough(lines.map(({ line }) => line), nearest.spot, headingOf(nearest.direction), lengthMetres / 2).chord;
    let [spot, layout]: [WorldPoint, MetroStation['layout']] = [nearest.spot, nearest.on.isSingleTrack ? 'single' : 'sides'];
    if (layout === 'single') {
      // Two decks with a track each, just far enough apart for a platform between them.
      const middleApart = (islandTracksApartMetres.min + islandTracksApartMetres.max) / 2;
      const [reachMetres, singles] = [(islandTracksApartMetres.max - islandTracksApartMetres.min) / 2, lines.filter(({ isSingleTrack }) => isSingleTrack)];
      const others = [middleApart, -middleApart].flatMap((metres) => nearestOnLines(singles, leftOf(nearest.spot, direction, metres), reachMetres) ?? []);
      if (others.length > 0) {
        const other = others.sort((one, two) => one.metres - two.metres)[0].spot;
        [spot, layout] = [{ x: (spot.x + other.x) / 2, z: (spot.z + other.z) / 2 }, 'island'];
      }
    }
    // Some are in the data twice, as a point and as an outline.
    if (!isOwn(spot) || stations.some((other) => Math.hypot(other.x - spot.x, other.z - spot.z) < apartMetres)) continue;
    stations.push({ name: wordsLeftOut.reduce((name, words) => name.replace(words, ''), place.tags.name).trim(), ...spot, headingDegrees: headingOf(direction), lineColour: lineColourAt(marked), layout });
  }
  return stations;
}

/** The stairs up to a station, one on each side of the road, wherever there is room for them; or where they were put by hand. */
export function entrancesOf({ name, x, z, headingDegrees }: MetroStation, isFree: (outline: WorldPoint[]) => boolean): Placed[] {
  const { lengthMetres, depthMetres, fromMiddleMetres, stepMetres, alongMetres, placedByHand } = rules.metroStations.entrances;
  if (placedByHand[name]) return placedByHand[name].map(({ lat, lon, headingDegrees: heading }) => ({ ...toWorld(lat, lon), headingDegrees: heading }));
  const along = { x: Math.sin((headingDegrees * Math.PI) / 180), z: -Math.cos((headingDegrees * Math.PI) / 180) };
  return [1, -1].flatMap((side) => {
    for (let outMetres = fromMiddleMetres.min; outMetres <= fromMiddleMetres.max; outMetres += stepMetres) {
      for (let shift = 0; shift <= alongMetres; shift += stepMetres) {
        for (const shiftMetres of shift === 0 ? [0] : [shift, -shift]) {
          const spot = leftOf(further({ x, z }, along, shiftMetres), along, side * outMetres);
          if (isFree(rectangle(spot, headingDegrees, lengthMetres, depthMetres))) return [{ ...spot, headingDegrees: side === 1 ? (headingDegrees + 180) % 360 : headingDegrees }];
        }
      }
    }
    return [];
  });
}

/** The platforms of the railway, as the data outlines them. A line without a width gets one. */
export function railwayPlatforms(places: OuterPlace[]): WorldPoint[][] {
  return places
    .filter(({ tags, line }) => tags.railway === 'platform' && !tags.subway && line.length > 3)
    .map(pointsOf)
    .filter((outline) => polygonArea(outline) > 0);
}

/** The towers of the big power lines, each facing along its line, and the cables from one to the next. */
export function powerLines(places: OuterPlace[]): { pylons: Placed[]; spans: Array<[WorldPoint, WorldPoint]> } {
  const lines = places.filter(({ tags }) => tags.power === 'line').map(pointsOf);
  const pylons = new Map<string, Placed>();
  const spans: Array<[WorldPoint, WorldPoint]> = [];
  const keyOf = ({ x, z }: WorldPoint) => `${Math.round(x)},${Math.round(z)}`;
  const towers = new Set(places.filter(({ tags }) => tags.power === 'tower').map((place) => keyOf(pointsOf(place)[0])));
  for (const line of lines) {
    line.forEach((point, index) => {
      const [before, after] = [line[index - 1] ?? point, line[index + 1] ?? point];
      if (towers.has(keyOf(point)) && !pylons.has(keyOf(point))) pylons.set(keyOf(point), { ...point, headingDegrees: headingOf({ x: after.x - before.x, z: after.z - before.z }) });
      const next = line[index + 1];
      if (next && towers.has(keyOf(point)) && towers.has(keyOf(next))) spans.push([point, next]);
    });
  }
  return { pylons: [...pylons.values()], spans };
}

const KIND_BY_RELIGION: Record<string, LandmarkKind> = { hindu: 'temple', jain: 'temple', muslim: 'mosque', sikh: 'gurudwara', christian: 'church' };

/** Domes, spires and minarets go on the roof of the house that is there; where there is none, a small one stands on the ground. */
export function landmarksOf(places: OuterPlace[], houseAt: (spot: WorldPoint, withinMetres: number) => { outline: WorldPoint[]; floors: number } | null, isFree: (outline: WorldPoint[]) => boolean): Landmark[] {
  const { onHouseWithinMetres, shareOfRoof, sizeMetres, alone } = rules.landmarks;
  return places.flatMap(({ tags, line, ...place }): Landmark[] => {
    const kind = tags.amenity === 'place_of_worship' ? KIND_BY_RELIGION[tags.religion ?? ''] : tags.man_made === 'water_tower' || tags.man_made === 'chimney' ? (tags.man_made.replace('_', '-') as LandmarkKind) : undefined;
    if (!kind) return [];
    const spot = centreOf(pointsOf({ ...place, tags, line }));
    if (kind === 'water-tower' || kind === 'chimney') {
      const isInHouse = houseAt(spot, 0) !== null;
      const size = alone.sizeMetres[kind];
      return isInHouse || !isFree(rectangle(spot, 0, size, size)) ? [] : [{ kind, ...spot, headingDegrees: 0, roofFloors: 0, sizeMetres: size }];
    }
    const house = houseAt(spot, onHouseWithinMetres);
    if (house) {
      const { middle, widthMetres, headingDegrees } = boxAlongLongestWall(house.outline.flatMap(({ x, z }) => [x, z]));
      if (!isInsidePolygon(middle.x, middle.z, house.outline)) return [];
      return [{ kind, ...middle, headingDegrees: Math.round(headingDegrees + 360) % 360, roofFloors: house.floors, sizeMetres: Math.max(sizeMetres.min, Math.min(sizeMetres.max, widthMetres * shareOfRoof)) }];
    }
    const size = alone.sizeMetres[kind];
    return isFree(rectangle(spot, 0, size, size)) ? [{ kind, ...spot, headingDegrees: 0, roofFloors: 0, sizeMetres: size }] : [];
  });
}
