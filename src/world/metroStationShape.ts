// What a metro station above the ground is made of. All of them are the one described in data/famous/metro-station.json, laid
// along the tracks as they really run there; which line it is on, its look, how many platforms it has and where its
// entrances stand make each a little different. The numbers are in data/config/landmarks.json → metroStations.

import * as THREE from 'three';
import { landmarks, streetStyles } from '../config/worldConfig';
import type { FamousThing } from '../schema/famousPlaceSchema';
import type { Flyover } from '../schema/mapOutputSchemas';
import type { OuterTile } from '../schema/outerSchemas';
import type { FamousPart } from './famousBuilder';
import { compassHeading } from './flyoverShape';
import { nearestPointOnSegment, pointsFromFlat } from './geometry';
import { LineThrough, type PlaceOnLine } from './lineThrough';
import { cornerOfTile, toMetres } from './outerPlaces';
import type { WorldPoint } from './projection';
import type { RaisedGround } from './raisedGround';
import { groupsOf } from './roadDetails';
import { SeededRandom } from './seededRandom';
import type { buildSignsMesh } from './signs';
import { directionOfHeading } from './viewAngles';

const rules = landmarks.metroStations;
type Look = (typeof rules.looks)[number];
export type StationSign = Parameters<typeof buildSignsMesh>[0][number];
type GroupThing = Extract<FamousThing, { make: 'group' }>;

/** Two tracks between two platforms, one track between two, or one platform between two tracks. */
export type MetroLayout = 'sides' | 'single' | 'island';

export interface MetroStation extends WorldPoint {
  /** Nothing else in the city goes by it. */
  key: string;
  name: string;
  lineColour: string;
  layout: MetroLayout;
  headingDegrees: number;
  deckMetres: number;
  entrances: Array<WorldPoint & { headingDegrees: number }>;
}

export function lookOfStation(name: string): Look {
  const wanted = rules.looksOf[name];
  return rules.looks.find((look) => look.name === wanted) ?? new SeededRandom(`metro look ${name}`).pick(rules.looks);
}

/** What stands for the colours of the description on one of them. */
export function coloursOfStation(name: string, lineColour: string): Record<string, string> {
  return { ...lookOfStation(name).colours, 'metro-violet': rules.lineColours[lineColour] };
}

export function stationsInTile(tile: OuterTile): MetroStation[] {
  const corner = cornerOfTile(tile.key);
  const placed = [...groupsOf(tile.landmarks, 6)].map(([kind, x, z, headingDegrees, lift]) => ({ kind: tile.landmarkKinds[kind], x: corner.x + toMetres(x), z: corner.z + toMetres(z), headingDegrees, deckMetres: toMetres(lift) }));
  const stations = placed.flatMap(({ kind, ...place }): MetroStation[] => {
    const [what, lineColour, layout] = kind.split(':');
    if (what !== 'metro-station') return [];
    const name = tile.names.find(({ at: [x, z] }) => Math.hypot(corner.x + toMetres(x) - place.x, corner.z + toMetres(z) - place.z) < 1)?.text ?? '';
    return [{ ...place, key: `metro-station ${place.x.toFixed(1)},${place.z.toFixed(1)}`, name, lineColour, layout: layout as MetroLayout, entrances: [] }];
  });
  for (const [fromX, fromZ, toX, toZ] of groupsOf(tile.waysAcross, 5)) {
    const [entrance, inside] = [{ x: corner.x + toMetres(fromX), z: corner.z + toMetres(fromZ) }, { x: corner.x + toMetres(toX), z: corner.z + toMetres(toZ) }];
    const metresFrom = (station: MetroStation) => Math.hypot(station.x - inside.x, station.z - inside.z);
    const station = stations.reduce((nearest, other) => (metresFrom(other) < metresFrom(nearest) ? other : nearest));
    const headingDegrees = placed.find(({ kind, x, z }) => kind.startsWith('metro-entrance') && Math.hypot(x - entrance.x, z - entrance.z) < 1)!.headingDegrees;
    station.entrances.push({ ...entrance, headingDegrees });
  }
  return stations;
}

export const acrossOf = ({ x, z }: WorldPoint): WorldPoint => ({ x: -z, z: x });
/** As the pieces are described: x along, y up, z across. `rises`: so much up for each metre along. */
export const frameAt = (spot: WorldPoint, up: number, along: WorldPoint, rises = 0) => new THREE.Matrix4().makeBasis(new THREE.Vector3(along.x, rises, along.z), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-along.z, 0, along.x)).setPosition(spot.x, up, spot.z);

/** A place in a station: its floors are as level as the deck of the viaduct, which follows the land. */
interface StationPlace extends PlaceOnLine {
  /** Of the deck, above street level where the player starts. */
  levelMetres: number;
}

/** The line down the middle of a station, and how far from it the middles of its tracks are. */
class StationLine {
  private readonly tracks: LineThrough[];

  constructor(
    { layout, headingDegrees, ...spot }: MetroStation,
    private readonly viaducts: Flyover[],
    private readonly ground: RaisedGround,
  ) {
    const lines = viaducts.map(({ centreLine }) => pointsFromFlat(centreLine));
    const across = acrossOf(directionOfHeading(headingDegrees));
    const startsAt = layout !== 'island' ? [spot] : [1, -1].map((side) => nearestOn(lines, { x: spot.x + across.x * side * (rules.islandTracksApartMetres.min / 2), z: spot.z + across.z * side * (rules.islandTracksApartMetres.min / 2) }));
    this.tracks = startsAt.map((start) => new LineThrough(lines, start, headingDegrees, rules.lengthMetres / 2));
  }

  at(alongMetres: number): StationPlace {
    const [one, other = one] = this.tracks.map((track) => track.at(alongMetres));
    const along = { x: one.along.x + other.along.x, z: one.along.z + other.along.z };
    const metres = Math.hypot(along.x, along.z);
    return { x: (one.x + other.x) / 2, z: (one.z + other.z) / 2, along: { x: along.x / metres, z: along.z / metres }, levelMetres: this.levelAt(one) };
  }

  /** How steeply the deck goes up there. */
  risesAt(alongMetres: number): number {
    const LOOK_METRES = 4;
    const [behind, ahead] = [this.at(alongMetres - LOOK_METRES), this.at(alongMetres + LOOK_METRES)];
    return (ahead.levelMetres - behind.levelMetres) / (LOOK_METRES * 2);
  }

  /** The deck is straight from point to point, as flyovers.ts draws it. */
  private levelAt(spot: WorldPoint): number {
    let [nearestMetres, levelMetres] = [Infinity, 0];
    for (const { centreLine, heightsMetres } of this.viaducts) {
      for (let point = 0; point + 1 < heightsMetres.length; point++) {
        const [start, end] = [point, point + 1].map((index) => ({ x: centreLine[index * 2], z: centreLine[index * 2 + 1] }));
        const nearest = nearestPointOnSegment(spot.x, spot.z, start, end);
        const metres = Math.hypot(nearest.x - spot.x, nearest.z - spot.z);
        if (metres >= nearestMetres) continue;
        const share = Math.hypot(nearest.x - start.x, nearest.z - start.z) / (Math.hypot(end.x - start.x, end.z - start.z) || 1);
        const [startLevel, endLevel] = [this.ground.dryLandAt(start.x, start.z) + heightsMetres[point], this.ground.dryLandAt(end.x, end.z) + heightsMetres[point + 1]];
        [nearestMetres, levelMetres] = [metres, startLevel + (endLevel - startLevel) * share + streetStyles.surfaceHeightsMetres.road];
      }
    }
    return levelMetres;
  }

  apartAt(alongMetres: number): number {
    const [one, other = one] = this.tracks.map((track) => track.at(alongMetres));
    return Math.hypot(one.x - other.x, one.z - other.z);
  }
}

function nearestOn(lines: WorldPoint[][], spot: WorldPoint): WorldPoint {
  const places = lines.flatMap((line) => line.slice(1).map((end, index) => nearestPointOnSegment(spot.x, spot.z, line[index], end)));
  const metresTo = ({ x, z }: WorldPoint) => Math.hypot(x - spot.x, z - spot.z);
  return places.reduce((nearest, place) => (metresTo(place) < metresTo(nearest) ? place : nearest));
}

export interface DescribedStation {
  parts: FamousPart[];
  colours: Record<string, string>;
  /** Their heights are above street level where the player starts. */
  signs: StationSign[];
  forPeople: StationForPeople;
}

/** What its passengers need to know of it (npcs/stationPeople.ts). */
export interface StationForPeople {
  key: string;
  layout: MetroLayout;
  /** Metres along, up from the deck and across, to a spot in the world. */
  placeAt: (along: number, up: number, across: number) => THREE.Vector3;
  floorMetres: number;
  /** From the middle of the station to the edge of its platforms; the platform lies further out, or further in if it is an island. */
  edgeMetres: number;
  /** So much wider or narrower than described the island is. */
  islandStretch: number;
  pillars: Array<{ along: number; across: number }>;
  /** From the street up into the hall: by the escalator, and back by the stairs. */
  ways: Array<{ doorAlong: number; side: 1 | -1; up: THREE.Vector3[]; down: THREE.Vector3[] }>;
}

/** `common`: the things every station has (data/famous/metro-station.json → things). `viaducts`: those near it. */
export function describeStation(station: MetroStation, common: FamousThing[], viaducts: Flyover[], ground: RaisedGround): DescribedStation {
  const { hall, entrances: entranceRules, wayAcross, island } = rules;
  const look = lookOfStation(station.name);
  const line = new StationLine(station, viaducts, ground);
  const floorMetres = -hall.floorBelowDeckMetres;
  const heading = directionOfHeading(station.headingDegrees);
  /** Metres along and across from the middle of the station. */
  const placeInside = ({ x, z }: WorldPoint) => {
    const alongMetres = (x - station.x) * heading.x + (z - station.z) * heading.z;
    const middle = line.at(alongMetres);
    const across = acrossOf(middle.along);
    return { alongMetres, acrossMetres: (x - middle.x) * across.x + (z - middle.z) * across.z };
  };
  const bend = (place: THREE.Matrix4) => {
    const alongMetres = place.elements[12];
    const middle = line.at(alongMetres);
    return frameAt(middle, middle.levelMetres, middle.along, line.risesAt(alongMetres)).multiply(new THREE.Matrix4().makeTranslation(-alongMetres, 0, 0)).multiply(place);
  };
  const things: FamousThing[] = [...common];
  const pillarsInHall: StationForPeople['pillars'] = [];
  const add = (group: string, at: GroupThing['at'], more: Partial<GroupThing> = {}) => things.push({ make: 'group', group, at, ...more });

  const isIsland = station.layout === 'island';
  const islandStretch = isIsland ? (line.apartAt(0) / 2 - island.trackToPlatformMetres) / island.describedHalfWidthMetres : 1;
  add(`platforms-${station.layout}`, [0, 0, 0], isIsland ? { stretch: [1, 1, islandStretch] } : {});
  if (rules.gatesOnLines.includes(station.lineColour)) add(`platform-gates-${station.layout}`, [0, 0, 0], isIsland ? { stretch: [1, 1, islandStretch] } : {});
  add(`roof-${look.roof}`, [0, 0, 0]);
  if (look.extra) add(look.extra, [0, 0, 0]);

  // What carries it: a wide arm on every pillar of the viaduct, and in the hall the pillar itself.
  for (const { pillars } of viaducts) {
    for (const [x, z] of groupsOf(pillars, 3)) {
      const { alongMetres, acrossMetres } = placeInside({ x, z });
      if (Math.abs(alongMetres) > rules.lengthMetres / 2 || Math.abs(acrossMetres) > rules.widthMetres / 2) continue;
      if (Math.abs(alongMetres) > hall.lengthMetres / 2) add('pillar-arms', [alongMetres, 0, 0]);
      else {
        add('hall-arms', [alongMetres, floorMetres, 0]);
        add('pillar-in-hall', [alongMetres, floorMetres, acrossMetres]);
        pillarsInHall.push({ along: alongMetres, across: acrossMetres });
      }
    }
  }

  const parts: FamousPart[] = [{ things, from: new THREE.Matrix4(), bend }];
  const signs: StationSign[] = [];
  const ways: StationForPeople['ways'] = [];
  const doors: Record<'1' | '-1', number[]> = { 1: [], '-1': [] };
  for (const entrance of station.entrances) {
    const along = directionOfHeading(entrance.headingDegrees);
    // Its stairs climb towards the middle of the station.
    const end = (station.x - entrance.x) * along.x + (station.z - entrance.z) * along.z >= 0 ? 1 : -1;
    const across = acrossOf(along);
    const landing = { x: entrance.x + along.x * end * entranceRules.landingFromMiddleMetres - across.x * (entranceRules.depthMetres / 2), z: entrance.z + along.z * end * entranceRules.landingFromMiddleMetres - across.z * (entranceRules.depthMetres / 2) };
    const landsAt = placeInside(landing);
    const side = landsAt.acrossMetres > 0 ? 1 : -1;
    const furthest = (hall.lengthMetres - hall.doorwayMetres) / 2;
    const doorAt = Math.min(furthest, Math.max(-furthest, landsAt.alongMetres));
    doors[side].push(doorAt);

    const groundMetres = ground.heightAt(entrance.x, entrance.z);
    const doorPlace = line.at(doorAt);
    const landingLevel = doorPlace.levelMetres + floorMetres;
    const riseMetres = landingLevel - groundMetres;
    const from = frameAt(entrance, groundMetres, along);
    if (end < 0) from.scale(new THREE.Vector3(-1, 1, 1));
    parts.push({ things: [{ make: 'group', group: 'entrance', stretch: [1, riseMetres / entranceRules.describedRiseMetres, 1] }, { make: 'group', group: 'entrance-top', at: [0, riseMetres, 0] }], from });
    signs.push(...rules.signs.filter(({ on }) => on === 'entrance').flatMap((sign) => signsAt(sign, station.name, () => ({ ...entrance, along: { x: along.x * end, z: along.z * end }, levelMetres: landingLevel }), end)));

    const outwards = acrossOf(doorPlace.along);
    const door = { x: doorPlace.x + outwards.x * side * hall.wallFromMiddleMetres, z: doorPlace.z + outwards.z * side * hall.wallFromMiddleMetres };
    const spotOf = ([alongHere, up, acrossHere]: readonly [number, number, number]) => new THREE.Vector3(alongHere, up, acrossHere).applyMatrix4(from);
    const { escalator, stairs } = entranceRules.people;
    const inside = [new THREE.Vector3(landing.x, landingLevel, landing.z), new THREE.Vector3(door.x, landingLevel, door.z)];
    const climb = ({ footAlong, topAlong, across: acrossHere }: typeof stairs) => ([[footAlong - entranceRules.people.streetMetres, 0, acrossHere], [footAlong, 0, acrossHere], [topAlong, riseMetres, acrossHere], [entranceRules.landingFromMiddleMetres, riseMetres, 0]] as const).map(spotOf);
    ways.push({ doorAlong: doorAt, side, up: [...climb(escalator), ...inside], down: [...climb(stairs), ...inside].reverse() });
    const wayMetres = Math.hypot(door.x - landing.x, door.z - landing.z);
    const pieceCount = Math.max(1, Math.round(wayMetres / wayAcross.pieceMetres));
    const pieces = Array.from({ length: pieceCount }, (_, piece): GroupThing => ({ make: 'group', group: 'way-piece', at: [((piece + 0.5) * wayMetres) / pieceCount, 0, 0], stretch: [wayMetres / pieceCount / wayAcross.pieceMetres, 1, 1] }));
    parts.push({ things: pieces, from: frameAt(landing, landingLevel, { x: (door.x - landing.x) / wayMetres, z: (door.z - landing.z) / wayMetres }) });
  }

  // The walls of the hall go from doorway to doorway.
  for (const side of [1, -1] as const) {
    let from = -hall.lengthMetres / 2;
    const turnDegrees = side === 1 ? 0 : 180;
    for (const door of [...doors[side].sort((one, other) => one - other), null]) {
      const to = door === null ? hall.lengthMetres / 2 : door - hall.doorwayMetres / 2;
      const pieceCount = Math.max(1, Math.round((to - from) / hall.wallPieceMetres));
      const pieceMetres = (to - from) / pieceCount;
      if (pieceMetres > 0.05) for (let piece = 0; piece < pieceCount; piece++) add(look.walls, [from + (piece + 0.5) * pieceMetres, floorMetres, side * hall.wallFromMiddleMetres], { turnDegrees, stretch: [pieceMetres / hall.wallPieceMetres, 1, 1] });
      if (door === null) break;
      add('hall-doorway', [door, floorMetres, side * hall.wallFromMiddleMetres], { turnDegrees });
      from = door + hall.doorwayMetres / 2;
    }
  }

  signs.push(...rules.signs.filter(({ on, layouts }) => on === 'station' && (!layouts || layouts.includes(station.layout))).flatMap((sign) => signsAt(sign, station.name, (alongMetres) => line.at(alongMetres))));
  const forPeople: StationForPeople = {
    key: station.key,
    layout: station.layout,
    placeAt: (alongMetres, upMetres, acrossMetres) => {
      const middle = line.at(alongMetres);
      const right = acrossOf(middle.along);
      return new THREE.Vector3(middle.x + right.x * acrossMetres, middle.levelMetres + upMetres, middle.z + right.z * acrossMetres);
    },
    floorMetres,
    edgeMetres: isIsland ? island.describedHalfWidthMetres * islandStretch : rules.platformEdgeMetres[station.layout as 'sides' | 'single'],
    islandStretch,
    pillars: pillarsInHall,
    ways,
  };
  return { parts, colours: coloursOfStation(station.name, station.lineColour), signs, forPeople };
}

/** A described sign and its copies on the other sides. `isTurnedRound`: -1 where the thing it hangs on is built the other way round. */
function signsAt({ text, at: [alongMetres, upMetres, acrossMetres], faces, mirror, ...board }: (typeof rules.signs)[number], name: string, placeAt: (alongMetres: number) => StationPlace, isTurnedRound = 1): StationSign[] {
  const { on: _on, layouts: _layouts, ...look } = board;
  const ends = mirror === 'along' || mirror === 'both' ? [1, -1] : [1];
  const sides = mirror === 'across' || mirror === 'both' ? [1, -1] : [1];
  const [facesAlong, facesAcross] = { along: [1, 0], back: [-1, 0], across: [0, 1], inwards: [0, -1] }[faces];
  return ends.flatMap((end) =>
    sides.map((side): StationSign => {
      const place = placeAt(alongMetres * end);
      const right = acrossOf(place.along);
      const isOnStation = placeAt.length > 0;
      const [out, forth] = [acrossMetres * side * isTurnedRound, isOnStation ? 0 : alongMetres * end];
      const facing = { x: place.along.x * facesAlong * end + right.x * facesAcross * side * isTurnedRound, z: place.along.z * facesAlong * end + right.z * facesAcross * side * isTurnedRound };
      return {
        ...look,
        lines: text.map((line) => line.replace('{name}', name)),
        x: place.x + right.x * out + place.along.x * forth,
        z: place.z + right.z * out + place.along.z * forth,
        headingDegrees: (compassHeading(facing) + 360) % 360,
        bottomMetres: upMetres + place.levelMetres,
      };
    }),
  );
}
